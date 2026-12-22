-- Fix cashbox exchange inventory consumption and enforce actual ledger cash availability.
CREATE OR REPLACE FUNCTION public.fiat_inventory_exchange_out(
 p_entry_id uuid,p_account_id uuid,p_currency text,p_amount numeric,p_company_wide boolean,
 p_description text,p_user_id uuid
) RETURNS TABLE(cost_usd numeric,shortage_quantity numeric)
LANGUAGE plpgsql AS $$
DECLARE
 v_total_qty numeric:=0; v_total_cost numeric:=0; v_avg numeric:=0;
 v_available numeric:=0; v_ratio numeric:=0; v_cost_out numeric:=0;
 r record; v_qty_take numeric; v_cost_take numeric; v_qty_delta numeric;
BEGIN
 IF p_currency NOT IN ('USD','EUR','SYP') THEN cost_usd:=0;shortage_quantity:=0;RETURN NEXT;RETURN; END IF;
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'مبلغ الصرف غير صالح'; END IF;

 IF p_company_wide THEN
  PERFORM 1 FROM public.fiat_inventory_balances WHERE currency_code=p_currency ORDER BY account_id FOR UPDATE;
  SELECT COALESCE(sum(quantity_on_hand),0),COALESCE(sum(total_cost_usd),0)
   INTO v_total_qty,v_total_cost FROM public.fiat_inventory_balances WHERE currency_code=p_currency;
  v_available:=LEAST(p_amount,GREATEST(v_total_qty,0));
  IF v_total_qty>0 THEN v_avg:=v_total_cost/v_total_qty; END IF;
  v_cost_out:=v_available*v_avg;
  IF v_total_qty>0 THEN v_ratio:=v_available/v_total_qty; END IF;
  FOR r IN SELECT * FROM public.fiat_inventory_balances
           WHERE currency_code=p_currency AND (quantity_on_hand<>0 OR total_cost_usd<>0)
           ORDER BY account_id LOOP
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
  SELECT * INTO r FROM public.fiat_inventory_balances
   WHERE account_id=p_account_id AND currency_code=p_currency FOR UPDATE;
  IF NOT FOUND THEN
   INSERT INTO public.fiat_inventory_balances(account_id,currency_code,quantity_on_hand,total_cost_usd)
   VALUES(p_account_id,p_currency,0,0) ON CONFLICT(account_id,currency_code) DO NOTHING;
   SELECT * INTO r FROM public.fiat_inventory_balances
    WHERE account_id=p_account_id AND currency_code=p_currency FOR UPDATE;
  END IF;
  v_available:=LEAST(p_amount,GREATEST(r.quantity_on_hand,0));
  IF r.quantity_on_hand>0 THEN v_avg:=r.total_cost_usd/r.quantity_on_hand; END IF;
  v_cost_out:=v_available*v_avg;
  IF v_available>0 THEN
   UPDATE public.fiat_inventory_balances
    SET quantity_on_hand=GREATEST(quantity_on_hand-v_available,0),
        total_cost_usd=CASE WHEN quantity_on_hand-v_available<=0 THEN 0
                            ELSE GREATEST(total_cost_usd-v_cost_out,0) END,
        updated_at=now()
    WHERE account_id=p_account_id AND currency_code=p_currency;
   INSERT INTO public.fiat_inventory_movements(journal_entry_id,account_id,related_account_id,currency_code,movement_type,quantity_delta,cost_delta_usd,description,created_by)
   VALUES(p_entry_id,p_account_id,NULL,p_currency,'EXCHANGE_OUT',-v_available,-v_cost_out,p_description,p_user_id);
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

CREATE OR REPLACE FUNCTION public.record_exchange_operation(
 p_user_id uuid,p_account_id uuid,p_received_amount numeric,p_received_currency text,
 p_paid_amount numeric,p_paid_currency text,p_description text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
 v_account public.accounts%ROWTYPE; v_received_ledger uuid; v_paid_ledger uuid;
 v_received_clear uuid; v_paid_clear uuid; v_lines jsonb:='[]'::jsonb;
 v_entry_id uuid; v_description text; v_cash_balance numeric:=0;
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
  PERFORM 1 FROM public.ledger_accounts WHERE id=v_paid_ledger FOR UPDATE;
  SELECT COALESCE(sum(jl.debit_amount-jl.credit_amount),0) INTO v_cash_balance
   FROM public.journal_lines jl JOIN public.journal_entries je ON je.id=jl.entry_id
   WHERE jl.ledger_account_id=v_paid_ledger AND jl.currency_code=p_paid_currency AND je.status='POSTED';
  IF v_cash_balance+0.00000001<p_paid_amount THEN
   RAISE EXCEPTION 'رصيد الصندوق النقدي غير كافٍ؛ المتاح % والمطلوب %',v_cash_balance,p_paid_amount;
  END IF;
  v_lines:=jsonb_build_array(
   jsonb_build_object('ledger_account_id',v_received_ledger,'branch_id',v_account.branch_id,'currency_code',p_received_currency,'debit_amount',p_received_amount,'credit_amount',0,'memo','عملة مستلمة من العميل'),
   jsonb_build_object('ledger_account_id',v_received_clear,'branch_id',v_account.branch_id,'currency_code',p_received_currency,'debit_amount',0,'credit_amount',p_received_amount,'memo','مقاصة العملة المستلمة'),
   jsonb_build_object('ledger_account_id',v_paid_clear,'branch_id',v_account.branch_id,'currency_code',p_paid_currency,'debit_amount',p_paid_amount,'credit_amount',0,'memo','مقاصة العملة المدفوعة'),
   jsonb_build_object('ledger_account_id',v_paid_ledger,'branch_id',v_account.branch_id,'currency_code',p_paid_currency,'debit_amount',0,'credit_amount',p_paid_amount,'memo','عملة مدفوعة للعميل')
  );
 ELSE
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