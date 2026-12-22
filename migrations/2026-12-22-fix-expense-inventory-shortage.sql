CREATE OR REPLACE FUNCTION public.fiat_inventory_expense_out(
 p_entry_id uuid,p_account_id uuid,p_currency text,p_amount numeric,p_description text,p_user_id uuid
) RETURNS TABLE(cost_usd numeric,shortage_quantity numeric)
LANGUAGE plpgsql AS $$
DECLARE
 v public.fiat_inventory_balances%ROWTYPE;
 v_available numeric:=0; v_avg numeric:=0; v_cost numeric:=0;
BEGIN
 IF p_currency NOT IN ('USD','EUR','SYP') THEN cost_usd:=0;shortage_quantity:=0;RETURN NEXT;RETURN; END IF;
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'مبلغ المصروف غير صالح'; END IF;
 SELECT * INTO v FROM public.fiat_inventory_balances
  WHERE account_id=p_account_id AND currency_code=p_currency FOR UPDATE;
 IF NOT FOUND THEN
  INSERT INTO public.fiat_inventory_balances(account_id,currency_code,quantity_on_hand,total_cost_usd)
  VALUES(p_account_id,p_currency,0,0) ON CONFLICT(account_id,currency_code) DO NOTHING;
  SELECT * INTO v FROM public.fiat_inventory_balances
   WHERE account_id=p_account_id AND currency_code=p_currency FOR UPDATE;
 END IF;
 v_available:=LEAST(p_amount,GREATEST(v.quantity_on_hand,0));
 IF v.quantity_on_hand>0 THEN v_avg:=v.total_cost_usd/v.quantity_on_hand; END IF;
 v_cost:=v_available*v_avg;
 IF v_available>0 THEN
  UPDATE public.fiat_inventory_balances
   SET quantity_on_hand=GREATEST(quantity_on_hand-v_available,0),
       total_cost_usd=CASE WHEN quantity_on_hand-v_available<=0 THEN 0
                           ELSE GREATEST(total_cost_usd-v_cost,0) END,
       updated_at=now()
   WHERE account_id=p_account_id AND currency_code=p_currency;
  INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,realized_profit_usd,description,created_by)
  VALUES(p_entry_id,p_account_id,p_currency,'EXPENSE',-v_available,-v_cost,0,p_description,p_user_id);
 END IF;
 shortage_quantity:=GREATEST(p_amount-v_available,0);
 IF shortage_quantity>0 THEN
  INSERT INTO public.fiat_inventory_shortages(journal_entry_id,account_id,currency_code,quantity_delta,cost_delta_usd,description,created_by)
  VALUES(p_entry_id,p_account_id,p_currency,shortage_quantity,0,'نقص مخزون ناتج عن مصروف نقدي: '||COALESCE(p_description,''),p_user_id);
 END IF;
 cost_usd:=v_cost;
 RETURN NEXT;
END; $$;

CREATE OR REPLACE FUNCTION public.record_cash_expense(
 p_user_id uuid,p_cashbox_id uuid,p_category text,p_amount numeric,p_currency text,p_description text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
 v_cash_id uuid; v_expense_id uuid; v_entry_id uuid; v_branch_id uuid;
 v_entry_description text; v_cash_balance numeric:=0;
BEGIN
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'Expense amount must be positive'; END IF;
 IF p_category NOT IN ('SALARIES','RENT','ELECTRICITY','INTERNET','TRANSPORT','HOSPITALITY','OTHER') THEN RAISE EXCEPTION 'Invalid expense category'; END IF;
 PERFORM 1 FROM public.app_users WHERE id=p_user_id AND is_active=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'User is missing or inactive'; END IF;
 SELECT branch_id INTO v_branch_id FROM public.accounts
  WHERE id=p_cashbox_id AND account_type='CASHBOX' AND is_active=true FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cashbox is missing or inactive'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.account_currencies WHERE account_id=p_cashbox_id AND currency_code=p_currency) THEN RAISE EXCEPTION 'Currency is not enabled for this cashbox'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=p_currency AND is_active=true) THEN RAISE EXCEPTION 'Currency is missing or inactive'; END IF;
 v_cash_id:=public.ensure_operation_ledger(p_cashbox_id,p_currency,'CASH');
 PERFORM 1 FROM public.ledger_accounts WHERE id=v_cash_id FOR UPDATE;
 SELECT COALESCE(sum(jl.debit_amount-jl.credit_amount),0) INTO v_cash_balance
  FROM public.journal_lines jl JOIN public.journal_entries je ON je.id=jl.entry_id
  WHERE jl.ledger_account_id=v_cash_id AND jl.currency_code=p_currency AND je.status='POSTED';
 IF v_cash_balance+0.00000001<p_amount THEN
  RAISE EXCEPTION 'رصيد الصندوق النقدي غير كافٍ للمصروف؛ المتاح % والمطلوب %',v_cash_balance,p_amount;
 END IF;
 INSERT INTO public.ledger_accounts(code,name_ar,category,currency_code)
 VALUES('EXP-'||p_category||'-'||p_currency,
  CASE p_category WHEN 'SALARIES' THEN 'مصروف رواتب' WHEN 'RENT' THEN 'مصروف إيجار'
   WHEN 'ELECTRICITY' THEN 'مصروف كهرباء' WHEN 'INTERNET' THEN 'مصروف إنترنت'
   WHEN 'TRANSPORT' THEN 'مصروف نقل' WHEN 'HOSPITALITY' THEN 'مصروف ضيافة' ELSE 'مصروفات أخرى' END||' '||p_currency,
  'EXPENSE',p_currency)
 ON CONFLICT(code) DO UPDATE SET is_active=true RETURNING id INTO v_expense_id;
 v_entry_description:=COALESCE(NULLIF(trim(p_description),''),'مصروف يومي');
 INSERT INTO public.journal_entries(entry_type,description,created_by) VALUES('EXPENSE',v_entry_description,p_user_id) RETURNING id INTO v_entry_id;
 INSERT INTO public.journal_lines(entry_id,line_no,ledger_account_id,branch_id,currency_code,debit_amount,credit_amount,memo)
 VALUES(v_entry_id,1,v_expense_id,v_branch_id,p_currency,p_amount,0,v_entry_description),
       (v_entry_id,2,v_cash_id,v_branch_id,p_currency,0,p_amount,v_entry_description);
 INSERT INTO public.expenses(journal_entry_id,branch_id,paid_from_account,category,amount,currency_code,description,created_by)
 VALUES(v_entry_id,v_branch_id,p_cashbox_id,p_category,p_amount,p_currency,v_entry_description,p_user_id);
 PERFORM public.post_journal_entry(v_entry_id,p_user_id);
 RETURN v_entry_id;
END; $$;

CREATE OR REPLACE FUNCTION public.apply_fiat_inventory_cost()
RETURNS trigger LANGUAGE plpgsql AS $$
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
     SELECT COALESCE(sum(credit_amount),0) INTO v_cost FROM public.journal_lines WHERE entry_id=NEW.id AND party_effect='ALAYH' AND currency_code=o.from_currency;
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
     v_in_cost:=o.from_amount; IF v_shortage=0 THEN v_profit:=o.from_amount-v_cost; ELSE v_profit:=0; END IF;
    ELSIF o.to_currency='USD' THEN v_in_cost:=o.to_amount;
    ELSE v_in_cost:=v_cost;
    END IF;
    PERFORM public.fiat_inventory_exchange_in(NEW.id,o.from_account_id,o.from_currency,o.from_amount,v_in_cost,v_profit,NEW.description,NEW.created_by);
   END IF;
  ELSE
   SELECT * INTO e FROM public.expenses WHERE journal_entry_id=NEW.id;
   IF FOUND THEN
    PERFORM public.fiat_inventory_expense_out(NEW.id,e.paid_from_account,e.currency_code,e.amount,NEW.description,NEW.created_by);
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
   UPDATE public.fiat_inventory_balances SET quantity_on_hand=GREATEST(quantity_on_hand-m.quantity_delta,0),
    total_cost_usd=CASE WHEN GREATEST(quantity_on_hand-m.quantity_delta,0)=0 THEN 0 ELSE GREATEST(total_cost_usd-m.cost_delta_usd,0) END,updated_at=now()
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