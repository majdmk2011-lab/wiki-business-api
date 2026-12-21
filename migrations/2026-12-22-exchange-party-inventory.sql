-- Exchange operations on party accounts are reference-only for party statements.
-- Inventory is tracked at company level; shortages are explicit and never block the exchange.
CREATE TABLE IF NOT EXISTS public.fiat_inventory_shortages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  currency_code varchar NOT NULL REFERENCES public.currencies(code),
  quantity_delta numeric NOT NULL,
  cost_delta_usd numeric NOT NULL DEFAULT 0,
  description text,
  created_by uuid REFERENCES public.app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (quantity_delta <> 0 OR cost_delta_usd <> 0)
);
CREATE INDEX IF NOT EXISTS fiat_inventory_shortages_currency_idx
  ON public.fiat_inventory_shortages(currency_code,created_at);
CREATE INDEX IF NOT EXISTS fiat_inventory_shortages_entry_idx
  ON public.fiat_inventory_shortages(journal_entry_id);

CREATE OR REPLACE FUNCTION public.record_exchange_operation(
 p_user_id uuid,p_account_id uuid,p_received_amount numeric,p_received_currency text,
 p_paid_amount numeric,p_paid_currency text,p_description text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
 v_account public.accounts%ROWTYPE; v_received_ledger uuid; v_paid_ledger uuid;
 v_received_clear uuid; v_paid_clear uuid; v_lines jsonb:='[]'::jsonb;
 v_entry_id uuid; v_description text;
BEGIN
 IF p_received_amount IS NULL OR p_received_amount<=0 OR p_paid_amount IS NULL OR p_paid_amount<=0 THEN
  RAISE EXCEPTION 'Both exchange amounts must be greater than zero';
 END IF;
 IF p_received_currency IS NULL OR p_paid_currency IS NULL OR p_received_currency=p_paid_currency THEN
  RAISE EXCEPTION 'Exchange currencies must differ';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.app_users WHERE id=p_user_id AND is_active=true) THEN
  RAISE EXCEPTION 'User does not exist or is inactive';
 END IF;
 SELECT * INTO v_account FROM public.accounts WHERE id=p_account_id AND is_active=true FOR UPDATE;
 IF NOT FOUND OR v_account.account_type NOT IN ('CASHBOX','WALLET','CUSTOMER','EXCHANGER','COMPANY') THEN
  RAISE EXCEPTION 'Exchange account is missing, inactive, or unsupported';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=p_received_currency AND is_active=true) OR
    NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=p_paid_currency AND is_active=true) THEN
  RAISE EXCEPTION 'Exchange currency is missing or inactive';
 END IF;
 INSERT INTO public.account_currencies(account_id,currency_code,added_by)
 VALUES(p_account_id,p_received_currency,p_user_id),(p_account_id,p_paid_currency,p_user_id)
 ON CONFLICT(account_id,currency_code) DO NOTHING;
 INSERT INTO public.ledger_accounts(code,name_ar,category,account_id,currency_code,is_active)
 VALUES('FXCLR-'||p_received_currency,'مقاصة عمليات الصرافة '||p_received_currency,'CLEARING',NULL,p_received_currency,true)
 ON CONFLICT(code) DO UPDATE SET is_active=true RETURNING id INTO v_received_clear;
 INSERT INTO public.ledger_accounts(code,name_ar,category,account_id,currency_code,is_active)
 VALUES('FXCLR-'||p_paid_currency,'مقاصة عمليات الصرافة '||p_paid_currency,'CLEARING',NULL,p_paid_currency,true)
 ON CONFLICT(code) DO UPDATE SET is_active=true RETURNING id INTO v_paid_clear;

 IF v_account.account_type IN ('CASHBOX','WALLET') THEN
  v_received_ledger:=public.ensure_operation_ledger(p_account_id,p_received_currency,'CASH');
  v_paid_ledger:=public.ensure_operation_ledger(p_account_id,p_paid_currency,'CASH');
  v_lines:=jsonb_build_array(
   jsonb_build_object('ledger_account_id',v_received_ledger,'branch_id',v_account.branch_id,'currency_code',p_received_currency,'debit_amount',p_received_amount,'credit_amount',0,'memo','عملة مستلمة من العميل'),
   jsonb_build_object('ledger_account_id',v_received_clear,'branch_id',v_account.branch_id,'currency_code',p_received_currency,'debit_amount',0,'credit_amount',p_received_amount,'memo','مقاصة العملة المستلمة'),
   jsonb_build_object('ledger_account_id',v_paid_clear,'branch_id',v_account.branch_id,'currency_code',p_paid_currency,'debit_amount',p_paid_amount,'credit_amount',0,'memo','مقاصة العملة المدفوعة'),
   jsonb_build_object('ledger_account_id',v_paid_ledger,'branch_id',v_account.branch_id,'currency_code',p_paid_currency,'debit_amount',0,'credit_amount',p_paid_amount,'memo','عملة مدفوعة للعميل')
  );
 ELSE
  -- Keep the linked party as operation metadata only. Zero-net clearing lines
  -- satisfy the journal's per-currency balance without touching party ledgers.
  v_lines:=jsonb_build_array(
   jsonb_build_object('ledger_account_id',v_received_clear,'branch_id',v_account.branch_id,'currency_code',p_received_currency,'debit_amount',p_received_amount,'credit_amount',0,'memo','قيد توثيقي لعملية صرافة - دون حركة على حساب الطرف'),
   jsonb_build_object('ledger_account_id',v_received_clear,'branch_id',v_account.branch_id,'currency_code',p_received_currency,'debit_amount',0,'credit_amount',p_received_amount,'memo','مقابِل توثيقي دون أثر على حساب الطرف'),
   jsonb_build_object('ledger_account_id',v_paid_clear,'branch_id',v_account.branch_id,'currency_code',p_paid_currency,'debit_amount',p_paid_amount,'credit_amount',0,'memo','قيد توثيقي لعملية صرافة - دون حركة على حساب الطرف'),
   jsonb_build_object('ledger_account_id',v_paid_clear,'branch_id',v_account.branch_id,'currency_code',p_paid_currency,'debit_amount',0,'credit_amount',p_paid_amount,'memo','مقابِل توثيقي دون أثر على حساب الطرف')
  );
 END IF;

 v_description:=COALESCE(NULLIF(btrim(p_description),''),'عملية صرافة مع '||v_account.name);
 v_entry_id:=public.create_and_post_operation(
  p_user_id,'CROSS_CURRENCY_TRANSFER','TRANSFER',v_description,v_lines,
  jsonb_build_object('from_account_id',p_account_id,'to_account_id',p_account_id,
   'from_amount',p_received_amount,'from_currency',p_received_currency,
   'to_amount',p_paid_amount,'to_currency',p_paid_currency,
   'execution_rate',p_paid_amount/p_received_amount,'commission_amount',0,
   'details','EXCHANGE_OPERATION')
 );
 RETURN v_entry_id;
END; $$;

CREATE OR REPLACE FUNCTION public.fiat_inventory_exchange_out(
 p_entry_id uuid,p_account_id uuid,p_currency text,p_amount numeric,
 p_company_wide boolean,p_description text,p_user_id uuid
) RETURNS TABLE(cost_usd numeric,shortage_quantity numeric)
LANGUAGE plpgsql AS $$
DECLARE
 v_total_qty numeric:=0; v_total_cost numeric:=0; v_avg numeric:=0;
 v_available numeric:=0; v_ratio numeric:=0; v_cost_out numeric:=0;
 r record; v_qty_take numeric; v_cost_take numeric; v_qty_delta numeric;
BEGIN
 IF p_currency NOT IN ('USD','EUR','SYP') THEN cost_usd:=0;shortage_quantity:=0;RETURN NEXT;RETURN; END IF;
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'مبلغ الصرف غير صالح'; END IF;
 PERFORM 1 FROM public.fiat_inventory_balances WHERE currency_code=p_currency ORDER BY account_id FOR UPDATE;
 SELECT COALESCE(sum(quantity_on_hand),0),COALESCE(sum(total_cost_usd),0)
 INTO v_total_qty,v_total_cost FROM public.fiat_inventory_balances WHERE currency_code=p_currency;
 v_available:=LEAST(p_amount,GREATEST(v_total_qty,0));
 IF v_total_qty>0 THEN v_avg:=v_total_cost/v_total_qty; END IF;
 v_cost_out:=v_available*v_avg;

 IF p_company_wide THEN
  IF v_total_qty>0 THEN v_ratio:=v_available/v_total_qty; END IF;
  FOR r IN SELECT * FROM public.fiat_inventory_balances WHERE currency_code=p_currency AND (quantity_on_hand<>0 OR total_cost_usd<>0) ORDER BY account_id LOOP
   v_qty_take:=r.quantity_on_hand*v_ratio;
   v_cost_take:=r.total_cost_usd*v_ratio;
   UPDATE public.fiat_inventory_balances
    SET quantity_on_hand=GREATEST(quantity_on_hand-v_qty_take,0),
        total_cost_usd=GREATEST(total_cost_usd-v_cost_take,0),updated_at=now()
    WHERE account_id=r.account_id AND currency_code=p_currency;
   IF abs(v_qty_take)>0.0000000001 OR abs(v_cost_take)>0.0000000001 THEN
    INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,related_account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,description,created_by)
    VALUES(p_entry_id,r.account_id,p_account_id,p_currency,'EXCHANGE_OUT',-v_qty_take,-v_cost_take,p_description,p_user_id);
   END IF;
  END LOOP;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.fiat_inventory_balances WHERE account_id=p_account_id AND currency_code=p_currency) THEN
   RAISE EXCEPTION 'لا يوجد رصيد افتتاحي للعملة % في الحساب المحدد',p_currency;
  END IF;
  IF (SELECT quantity_on_hand FROM public.fiat_inventory_balances WHERE account_id=p_account_id AND currency_code=p_currency)<p_amount THEN
   RAISE EXCEPTION 'رصيد الصندوق غير كافٍ لتنفيذ الحركة النقدية الفعلية';
  END IF;
  IF v_total_cost>0 THEN v_ratio:=LEAST(v_cost_out/v_total_cost,1); END IF;
  FOR r IN SELECT * FROM public.fiat_inventory_balances WHERE currency_code=p_currency AND total_cost_usd<>0 ORDER BY account_id LOOP
   v_cost_take:=r.total_cost_usd*v_ratio;
   v_qty_delta:=CASE WHEN r.account_id=p_account_id THEN -p_amount ELSE 0 END;
   UPDATE public.fiat_inventory_balances
    SET quantity_on_hand=GREATEST(quantity_on_hand+v_qty_delta,0),
        total_cost_usd=GREATEST(total_cost_usd-v_cost_take,0),updated_at=now()
    WHERE account_id=r.account_id AND currency_code=p_currency;
   INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,related_account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,description,created_by)
   VALUES(p_entry_id,r.account_id,p_account_id,p_currency,'EXCHANGE_OUT',v_qty_delta,-v_cost_take,p_description,p_user_id);
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM public.fiat_inventory_movements WHERE journal_entry_id=p_entry_id AND currency_code=p_currency AND movement_type='EXCHANGE_OUT' AND quantity_delta<>0) THEN
   UPDATE public.fiat_inventory_balances SET quantity_on_hand=quantity_on_hand-p_amount,updated_at=now()
   WHERE account_id=p_account_id AND currency_code=p_currency;
   INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,related_account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,description,created_by)
   VALUES(p_entry_id,p_account_id,NULL,p_currency,'EXCHANGE_OUT',-p_amount,0,p_description,p_user_id);
  END IF;
 END IF;

 shortage_quantity:=GREATEST(p_amount-v_available,0);
 IF shortage_quantity>0 THEN
  INSERT INTO public.fiat_inventory_shortages(journal_entry_id,account_id,currency_code,quantity_delta,cost_delta_usd,description,created_by)
  VALUES(p_entry_id,p_account_id,p_currency,shortage_quantity,0,'نقص مخزون ناتج عن عملية صرافة: '||COALESCE(p_description,''),p_user_id);
 END IF;
 cost_usd:=v_cost_out;
 RETURN NEXT;
END; $$;

CREATE OR REPLACE FUNCTION public.fiat_inventory_exchange_in(
 p_entry_id uuid,p_account_id uuid,p_currency text,p_amount numeric,p_cost_usd numeric,
 p_profit_usd numeric,p_description text,p_user_id uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_shortage numeric:=0;v_offset numeric:=0;v_remaining numeric:=0;v_offset_cost numeric:=0;v_remaining_cost numeric:=0;
BEGIN
 IF p_currency NOT IN ('USD','EUR','SYP') THEN RETURN; END IF;
 SELECT GREATEST(COALESCE(sum(quantity_delta),0),0) INTO v_shortage
 FROM public.fiat_inventory_shortages WHERE currency_code=p_currency;
 v_offset:=LEAST(p_amount,v_shortage);
 v_remaining:=p_amount-v_offset;
 IF v_offset>0 THEN
  v_offset_cost:=COALESCE(p_cost_usd,0)*(v_offset/p_amount);
  INSERT INTO public.fiat_inventory_shortages(journal_entry_id,account_id,currency_code,quantity_delta,cost_delta_usd,description,created_by)
  VALUES(p_entry_id,p_account_id,p_currency,-v_offset,v_offset_cost,'تسوية نقص مخزون سابق',p_user_id);
 END IF;
 v_remaining_cost:=GREATEST(COALESCE(p_cost_usd,0)-v_offset_cost,0);
 INSERT INTO public.fiat_inventory_balances(account_id,currency_code,quantity_on_hand,total_cost_usd)
 VALUES(p_account_id,p_currency,0,0) ON CONFLICT(account_id,currency_code) DO NOTHING;
 UPDATE public.fiat_inventory_balances
 SET quantity_on_hand=quantity_on_hand+v_remaining,
     total_cost_usd=total_cost_usd+v_remaining_cost,updated_at=now()
 WHERE account_id=p_account_id AND currency_code=p_currency;
 INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,realized_profit_usd,description,created_by)
 VALUES(p_entry_id,p_account_id,p_currency,'EXCHANGE_IN',v_remaining,v_remaining_cost,COALESCE(p_profit_usd,0),p_description,p_user_id);
END; $$;

CREATE OR REPLACE FUNCTION public.apply_fiat_inventory_cost() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 o public.operations%ROWTYPE; e public.expenses%ROWTYPE;
 v_account public.accounts%ROWTYPE; v_balance public.fiat_inventory_balances%ROWTYPE;
 v_cost numeric;v_profit numeric:=0;v_shortage numeric:=0;v_in_cost numeric:=0;
 m public.fiat_inventory_movements%ROWTYPE;v_reverse_entry uuid;s record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.fiat_inventory_settings WHERE id=true AND is_active) THEN RETURN NEW; END IF;
 IF OLD.status='DRAFT' AND NEW.status='POSTED' THEN
  SELECT * INTO o FROM public.operations WHERE journal_entry_id=NEW.id;
  IF FOUND THEN
   SELECT * INTO v_account FROM public.accounts WHERE id=o.from_account_id;
   IF o.operation_type='INTERNAL_TRANSFER' THEN
    v_cost:=abs(public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,-o.from_amount,NULL,0,'TRANSFER_OUT',o.to_account_id,NEW.description,NEW.created_by));
    PERFORM public.fiat_inventory_change(NEW.id,o.to_account_id,o.to_currency,o.to_amount,v_cost,0,'TRANSFER_IN',o.from_account_id,NEW.description,NEW.created_by);
   ELSIF o.operation_type='COMPANY_PARTY_TRANSFER' THEN
    IF o.details='COMPANY_TO_PARTY' THEN
     v_cost:=abs(public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,-o.from_amount,NULL,0,'PARTY_OUT',o.to_account_id,NEW.description,NEW.created_by));
     PERFORM public.fiat_inventory_change(NEW.id,o.to_account_id,o.to_currency,o.to_amount,v_cost,0,'PARTY_IN',o.from_account_id,NEW.description,NEW.created_by);
    ELSIF o.details='PARTY_TO_COMPANY' THEN
     SELECT COALESCE(sum(credit_amount),0) INTO v_cost FROM public.journal_lines
      WHERE entry_id=NEW.id AND party_effect='ALAYH' AND currency_code=o.from_currency;
     IF v_cost>0 THEN
      v_profit:=abs(public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,-v_cost,NULL,0,'PARTY_OUT',o.to_account_id,NEW.description,NEW.created_by));
      PERFORM public.fiat_inventory_change(NEW.id,o.to_account_id,o.to_currency,v_cost,v_profit,0,'PARTY_IN',o.from_account_id,NEW.description,NEW.created_by);
     END IF;
    END IF;
   ELSIF o.details='EXCHANGE_OPERATION' AND v_account.account_type IN ('CASHBOX','WALLET','CUSTOMER','EXCHANGER','COMPANY') THEN
    SELECT cost_usd,shortage_quantity INTO v_cost,v_shortage
    FROM public.fiat_inventory_exchange_out(NEW.id,o.from_account_id,o.to_currency,o.to_amount,
      v_account.account_type IN ('CUSTOMER','EXCHANGER','COMPANY'),NEW.description,NEW.created_by);
    IF o.from_currency='USD' THEN
     v_in_cost:=o.from_amount;
     IF v_shortage=0 THEN v_profit:=o.from_amount-v_cost; ELSE v_profit:=0; END IF;
    ELSIF o.to_currency='USD' THEN
     v_in_cost:=o.to_amount;
    ELSE
     v_in_cost:=v_cost;
    END IF;
    PERFORM public.fiat_inventory_exchange_in(NEW.id,o.from_account_id,o.from_currency,o.from_amount,
      v_in_cost,v_profit,NEW.description,NEW.created_by);
   END IF;
  ELSE
   SELECT * INTO e FROM public.expenses WHERE journal_entry_id=NEW.id;
   IF FOUND THEN
    PERFORM public.fiat_inventory_change(NEW.id,e.paid_from_account,e.currency_code,-e.amount,NULL,0,'EXPENSE',NULL,NEW.description,NEW.created_by);
   END IF;
  END IF;
 ELSIF OLD.status='POSTED' AND NEW.status='REVERSED' THEN
  SELECT id INTO v_reverse_entry FROM public.journal_entries WHERE reversal_of=NEW.id AND status='POSTED' LIMIT 1;
  IF v_reverse_entry IS NULL THEN RAISE EXCEPTION 'Posted reversal entry missing'; END IF;
  FOR m IN SELECT * FROM public.fiat_inventory_movements WHERE journal_entry_id=NEW.id ORDER BY created_at DESC,id DESC LOOP
   IF EXISTS(SELECT 1 FROM public.fiat_inventory_movements later WHERE later.account_id=m.account_id AND later.currency_code=m.currency_code AND later.created_at>m.created_at AND later.journal_entry_id IS DISTINCT FROM NEW.id AND later.movement_type<>'REVERSAL') THEN
    RAISE EXCEPTION 'يجب عكس حركات المخزون اللاحقة أولاً قبل عكس هذا القيد';
   END IF;
   SELECT * INTO v_balance FROM public.fiat_inventory_balances WHERE account_id=m.account_id AND currency_code=m.currency_code FOR UPDATE;
   IF NOT FOUND OR v_balance.quantity_on_hand-m.quantity_delta < -0.00000001 OR v_balance.total_cost_usd-m.cost_delta_usd < -0.00000001 THEN
    RAISE EXCEPTION 'لا يمكن عكس حركة تكلفة المخزون؛ الرصيد الحالي لا يسمح بذلك';
   END IF;
   UPDATE public.fiat_inventory_balances
    SET quantity_on_hand=GREATEST(quantity_on_hand-m.quantity_delta,0),
        total_cost_usd=CASE WHEN GREATEST(quantity_on_hand-m.quantity_delta,0)=0 THEN 0 ELSE GREATEST(total_cost_usd-m.cost_delta_usd,0) END,
        updated_at=now()
    WHERE account_id=m.account_id AND currency_code=m.currency_code;
   INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,related_account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,realized_profit_usd,description,created_by)
   VALUES(v_reverse_entry,m.account_id,m.related_account_id,m.currency_code,'REVERSAL',-m.quantity_delta,-m.cost_delta_usd,-m.realized_profit_usd,'عكس حركة تكلفة القيد '||NEW.entry_number,NEW.posted_by);
  END LOOP;
  FOR s IN SELECT * FROM public.fiat_inventory_shortages WHERE journal_entry_id=NEW.id ORDER BY created_at DESC,id DESC LOOP
   IF EXISTS(SELECT 1 FROM public.fiat_inventory_shortages later WHERE later.currency_code=s.currency_code AND later.created_at>s.created_at AND later.journal_entry_id IS DISTINCT FROM NEW.id) THEN
    RAISE EXCEPTION 'يجب عكس تسويات نقص المخزون اللاحقة أولاً قبل عكس هذا القيد';
   END IF;
   INSERT INTO public.fiat_inventory_shortages(journal_entry_id,account_id,currency_code,quantity_delta,cost_delta_usd,description,created_by)
   VALUES(v_reverse_entry,s.account_id,s.currency_code,-s.quantity_delta,-s.cost_delta_usd,'عكس تسوية نقص مخزون القيد '||NEW.entry_number,NEW.posted_by);
  END LOOP;
 END IF;
 RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_apply_fiat_inventory_cost ON public.journal_entries;
CREATE TRIGGER trg_apply_fiat_inventory_cost
AFTER UPDATE OF status ON public.journal_entries
FOR EACH ROW EXECUTE FUNCTION public.apply_fiat_inventory_cost();
