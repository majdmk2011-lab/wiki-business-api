CREATE TABLE IF NOT EXISTS public.fiat_inventory_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id=true),
  is_active boolean NOT NULL DEFAULT false,
  activated_at timestamptz,
  activated_by uuid REFERENCES public.app_users(id),
  activation_reason text
);
INSERT INTO public.fiat_inventory_settings(id,is_active) VALUES(true,false) ON CONFLICT(id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.activate_fiat_inventory(p_user_id uuid,p_reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_missing text;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.app_users WHERE id=p_user_id AND role='MANAGER' AND is_active) THEN
    RAISE EXCEPTION 'Only an active manager can activate fiat inventory';
  END IF;
  IF NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'سبب التفعيل مطلوب'; END IF;
  SELECT string_agg(a.name||' · '||ac.currency_code, '، ' ORDER BY a.name,ac.currency_code)
    INTO v_missing
  FROM public.accounts a
  JOIN public.account_currencies ac ON ac.account_id=a.id
  JOIN public.currencies c ON c.code=ac.currency_code AND c.is_active
  WHERE a.is_active AND a.account_type IN ('CASHBOX','WALLET')
    AND ac.currency_code IN ('USD','EUR','SYP')
    AND NOT EXISTS(SELECT 1 FROM public.fiat_inventory_movements m WHERE m.account_id=a.id AND m.currency_code=ac.currency_code AND m.movement_type='OPENING');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'لم تُدخل الأرصدة الافتتاحية لكل العملات المفعلة في الصناديق والمحافظ: %',v_missing; END IF;
  UPDATE public.fiat_inventory_settings SET is_active=true,activated_at=now(),activated_by=p_user_id,activation_reason=btrim(p_reason) WHERE id=true;
  INSERT INTO public.audit_log(actor_user_id,entity_type,entity_id,action,reason,after_data)
  VALUES(p_user_id,'FIAT_INVENTORY',p_user_id,'ACTIVATED',btrim(p_reason),jsonb_build_object('activated_at',now()));
END; $$;

CREATE OR REPLACE FUNCTION public.set_fiat_inventory_opening(
  p_user_id uuid,p_account_id uuid,p_currency text,p_quantity numeric,p_average_cost_usd numeric,p_reason text
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_account public.accounts%ROWTYPE; v_total numeric;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.app_users WHERE id=p_user_id AND role='MANAGER' AND is_active) THEN
    RAISE EXCEPTION 'Only an active manager can set fiat inventory opening';
  END IF;
  IF EXISTS(SELECT 1 FROM public.fiat_inventory_settings WHERE id=true AND is_active) THEN
    RAISE EXCEPTION 'تم تفعيل مخزون العملات؛ التصحيح اللاحق يجب أن يكون بحركة تصحيح موثقة';
  END IF;
  IF p_currency NOT IN ('USD','EUR','SYP') OR p_quantity IS NULL OR p_quantity<0 OR
     p_average_cost_usd IS NULL OR p_average_cost_usd<0 OR NULLIF(btrim(p_reason),'') IS NULL THEN
    RAISE EXCEPTION 'بيانات الرصيد الافتتاحي غير مكتملة أو غير صحيحة';
  END IF;
  IF p_currency='USD' AND p_average_cost_usd<>1 THEN RAISE EXCEPTION 'تكلفة الدولار المرجعي يجب أن تساوي 1'; END IF;
  IF p_quantity=0 AND p_average_cost_usd<>0 THEN RAISE EXCEPTION 'لا يمكن إدخال تكلفة مع كمية صفرية'; END IF;
  SELECT * INTO v_account FROM public.accounts WHERE id=p_account_id AND is_active=true;
  IF NOT FOUND OR v_account.account_type NOT IN ('CASHBOX','WALLET','CUSTOMER','EXCHANGER','COMPANY') THEN
    RAISE EXCEPTION 'الحساب غير صالح لمخزون الشركة';
  END IF;
  IF v_account.account_type IN ('CUSTOMER','EXCHANGER','COMPANY') THEN
    PERFORM public.ensure_operation_ledger(p_account_id,p_currency,'ALAYH');
  END IF;
  IF EXISTS(SELECT 1 FROM public.fiat_inventory_movements WHERE account_id=p_account_id AND currency_code=p_currency) THEN
    RAISE EXCEPTION 'توجد حركات مخزون لهذا الحساب وهذه العملة؛ لا يمكن استبدال الرصيد الافتتاحي';
  END IF;
  v_total:=round(p_quantity*p_average_cost_usd,8);
  INSERT INTO public.fiat_inventory_balances(account_id,currency_code,quantity_on_hand,total_cost_usd)
  VALUES(p_account_id,p_currency,p_quantity,v_total)
  ON CONFLICT(account_id,currency_code) DO UPDATE SET quantity_on_hand=EXCLUDED.quantity_on_hand,total_cost_usd=EXCLUDED.total_cost_usd,updated_at=now();
  INSERT INTO public.fiat_inventory_movements(account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,description,created_by)
  VALUES(p_account_id,p_currency,'OPENING',p_quantity,v_total,btrim(p_reason),p_user_id);
  INSERT INTO public.audit_log(actor_user_id,entity_type,entity_id,action,reason,after_data)
  VALUES(p_user_id,'FIAT_INVENTORY',p_account_id,'OPENING_SET',btrim(p_reason),
    jsonb_build_object('currency',p_currency,'quantity',p_quantity,'average_cost_usd',p_average_cost_usd,'total_cost_usd',v_total));
END; $$;

CREATE OR REPLACE FUNCTION public.fiat_inventory_change(
  p_entry_id uuid,p_account_id uuid,p_currency text,p_qty_delta numeric,p_cost_delta numeric,
  p_profit numeric,p_type text,p_related_account_id uuid,p_description text,p_user_id uuid
) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE v public.fiat_inventory_balances%ROWTYPE; v_cost_delta numeric;
BEGIN
  IF p_currency NOT IN ('USD','EUR','SYP') THEN RETURN 0; END IF;
  SELECT * INTO v FROM public.fiat_inventory_balances
   WHERE account_id=p_account_id AND currency_code=p_currency FOR UPDATE;
  IF NOT FOUND AND p_qty_delta>0 THEN
    INSERT INTO public.fiat_inventory_balances(account_id,currency_code,quantity_on_hand,total_cost_usd)
    VALUES(p_account_id,p_currency,0,0) ON CONFLICT(account_id,currency_code) DO NOTHING;
    SELECT * INTO v FROM public.fiat_inventory_balances
     WHERE account_id=p_account_id AND currency_code=p_currency FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'لا يوجد رصيد تكلفة افتتاحي للحساب % والعملة %',p_account_id,p_currency; END IF;
  IF p_qty_delta < 0 THEN
    IF v.quantity_on_hand + p_qty_delta < -0.00000001 THEN
      RAISE EXCEPTION 'رصيد مخزون % غير كافٍ في الحساب %؛ المتاح % والمطلوب %',p_currency,p_account_id,v.quantity_on_hand,abs(p_qty_delta);
    END IF;
    v_cost_delta := COALESCE(p_cost_delta, p_qty_delta * CASE WHEN v.quantity_on_hand>0 THEN v.total_cost_usd/v.quantity_on_hand ELSE 0 END);
  ELSE
    v_cost_delta := COALESCE(p_cost_delta,CASE WHEN p_currency='USD' THEN p_qty_delta ELSE 0 END);
  END IF;
  IF v.total_cost_usd + v_cost_delta < -0.00000001 THEN RAISE EXCEPTION 'تكلفة المخزون لا يمكن أن تصبح سالبة'; END IF;
  UPDATE public.fiat_inventory_balances
    SET quantity_on_hand=GREATEST(quantity_on_hand+p_qty_delta,0),
        total_cost_usd=CASE WHEN GREATEST(quantity_on_hand+p_qty_delta,0)=0 THEN 0 ELSE GREATEST(total_cost_usd+v_cost_delta,0) END,
        updated_at=now()
    WHERE account_id=p_account_id AND currency_code=p_currency;
  INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,related_account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,realized_profit_usd,description,created_by)
  VALUES(p_entry_id,p_account_id,p_related_account_id,p_currency,p_type,p_qty_delta,v_cost_delta,COALESCE(p_profit,0),p_description,p_user_id);
  RETURN v_cost_delta;
END; $$;

CREATE OR REPLACE FUNCTION public.apply_fiat_inventory_cost() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o public.operations%ROWTYPE; e public.expenses%ROWTYPE;
  v_account public.accounts%ROWTYPE; v_balance public.fiat_inventory_balances%ROWTYPE;
  v_cost numeric; v_profit numeric:=0; v_party_qty numeric:=0;
  m public.fiat_inventory_movements%ROWTYPE; v_reverse_entry uuid;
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
          SELECT COALESCE(sum(credit_amount),0) INTO v_party_qty FROM public.journal_lines
           WHERE entry_id=NEW.id AND party_effect='ALAYH' AND currency_code=o.from_currency;
          IF v_party_qty>0 THEN
            v_cost:=abs(public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,-v_party_qty,NULL,0,'PARTY_OUT',o.to_account_id,NEW.description,NEW.created_by));
            PERFORM public.fiat_inventory_change(NEW.id,o.to_account_id,o.to_currency,v_party_qty,v_cost,0,'PARTY_IN',o.from_account_id,NEW.description,NEW.created_by);
          END IF;
        END IF;
      ELSIF o.details='EXCHANGE_OPERATION' AND v_account.account_type IN ('CASHBOX','WALLET') THEN
        IF o.from_currency='USD' THEN
          v_cost:=abs(public.fiat_inventory_change(NEW.id,o.from_account_id,o.to_currency,-o.to_amount,NULL,0,'EXCHANGE_OUT',NULL,NEW.description,NEW.created_by));
          v_profit:=o.from_amount-v_cost;
          PERFORM public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,o.from_amount,o.from_amount,v_profit,'EXCHANGE_IN',NULL,NEW.description,NEW.created_by);
        ELSIF o.to_currency='USD' THEN
          PERFORM public.fiat_inventory_change(NEW.id,o.from_account_id,o.to_currency,-o.to_amount,-o.to_amount,0,'EXCHANGE_OUT',NULL,NEW.description,NEW.created_by);
          PERFORM public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,o.from_amount,o.to_amount,0,'EXCHANGE_IN',NULL,NEW.description,NEW.created_by);
        ELSE
          v_cost:=abs(public.fiat_inventory_change(NEW.id,o.from_account_id,o.to_currency,-o.to_amount,NULL,0,'EXCHANGE_OUT',NULL,NEW.description,NEW.created_by));
          PERFORM public.fiat_inventory_change(NEW.id,o.from_account_id,o.from_currency,o.from_amount,v_cost,0,'EXCHANGE_IN',NULL,NEW.description,NEW.created_by);
        END IF;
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
  END IF;
  RETURN NEW;
END; $$;