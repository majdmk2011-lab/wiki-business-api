-- Adds a cash-paid outgoing remittance path without posting any amount to the sender's party balance.
-- The sender remains a reference; the selected cashbox receives the cash directly.
DO $$
DECLARE v_def text; v_old text;
BEGIN
  v_def := pg_get_functiondef('public.record_broker_remittance(uuid,uuid,uuid,numeric,text,numeric,text,numeric,numeric,text)'::regprocedure);
  v_old := v_def;
  v_def := replace(v_def,'CREATE OR REPLACE FUNCTION public.record_broker_remittance(','CREATE OR REPLACE FUNCTION public.record_broker_remittance_cash(');
  v_def := replace(v_def,'p_description text DEFAULT NULL::text)','p_description text DEFAULT NULL::text, p_cashbox_id uuid DEFAULT NULL::uuid)');
  v_def := replace(v_def,'  v_sender public.accounts%ROWTYPE;','  v_sender public.accounts%ROWTYPE;
  v_cashbox public.accounts%ROWTYPE;');
  v_def := replace(v_def,'  v_sender_ledger uuid;','  v_sender_ledger uuid;
  v_cash_ledger uuid;');
  v_def := replace(v_def,'PERFORM 1 FROM public.accounts WHERE id IN (p_sender_id,p_broker_id) ORDER BY id FOR UPDATE;','PERFORM 1 FROM public.accounts WHERE id IN (p_sender_id,p_broker_id,p_cashbox_id) ORDER BY id FOR UPDATE;');
  v_def := replace(v_def,'  SELECT * INTO v_broker FROM public.accounts WHERE id=p_broker_id AND is_active=true;','  SELECT * INTO v_broker FROM public.accounts WHERE id=p_broker_id AND is_active=true;
  IF p_cashbox_id IS NOT NULL THEN SELECT * INTO v_cashbox FROM public.accounts WHERE id=p_cashbox_id AND is_active=true; END IF;');
  v_def := replace(v_def,'  IF v_broker.id IS NULL OR v_broker.account_type NOT IN (''CUSTOMER'',''COMPANY'') THEN RAISE EXCEPTION ''Recipient must be an active customer or company account''; END IF;','  IF v_broker.id IS NULL OR v_broker.account_type NOT IN (''CUSTOMER'',''COMPANY'') THEN RAISE EXCEPTION ''Recipient must be an active customer or company account''; END IF;
  IF p_cashbox_id IS NOT NULL AND (v_cashbox.id IS NULL OR v_cashbox.account_type NOT IN (''CASHBOX'',''WALLET'')) THEN RAISE EXCEPTION ''Cash payment requires an active company cashbox''; END IF;');
  v_def := replace(v_def,'  IF NOT EXISTS (SELECT 1 FROM public.account_currencies WHERE account_id=p_sender_id AND currency_code=p_from_currency)
     OR NOT EXISTS (SELECT 1 FROM public.account_currencies WHERE account_id=p_broker_id AND currency_code=p_to_currency) THEN','  IF (p_cashbox_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.account_currencies WHERE account_id=p_sender_id AND currency_code=p_from_currency))
     OR NOT EXISTS (SELECT 1 FROM public.account_currencies WHERE account_id=p_broker_id AND currency_code=p_to_currency)
     OR (p_cashbox_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.account_currencies WHERE account_id=p_cashbox_id AND currency_code=p_from_currency)) THEN');
  v_def := replace(v_def,'  v_sender_ledger := public.ensure_operation_ledger(p_sender_id,p_from_currency,''ALAYH'');','  IF p_cashbox_id IS NULL THEN v_sender_ledger := public.ensure_operation_ledger(p_sender_id,p_from_currency,''ALAYH''); ELSE v_cash_ledger := public.ensure_operation_ledger(p_cashbox_id,p_from_currency,''CASH''); END IF;');
  v_def := replace(v_def,'    jsonb_build_object(''ledger_account_id'',v_sender_ledger,''party_account_id'',p_sender_id,''branch_id'',v_sender.branch_id,''currency_code'',p_from_currency,''debit_amount'',p_from_amount,''credit_amount'',0,''party_effect'',''ALAYH'',''party_amount'',p_from_amount,''memo'',''إجمالي الحوالة على العميل شاملاً الأجور''),','    CASE WHEN p_cashbox_id IS NULL THEN jsonb_build_object(''ledger_account_id'',v_sender_ledger,''party_account_id'',p_sender_id,''branch_id'',v_sender.branch_id,''currency_code'',p_from_currency,''debit_amount'',p_from_amount,''credit_amount'',0,''party_effect'',''ALAYH'',''party_amount'',p_from_amount,''memo'',''إجمالي الحوالة على العميل شاملاً الأجور'') ELSE jsonb_build_object(''ledger_account_id'',v_cash_ledger,''branch_id'',v_cashbox.branch_id,''currency_code'',p_from_currency,''debit_amount'',p_from_amount,''credit_amount'',0,''memo'',''استلام نقد الحوالة في صندوق الشركة'') END,');
  v_def := replace(v_def,'jsonb_build_object(''ledger_account_id'',v_from_clear,''branch_id'',v_sender.branch_id,','jsonb_build_object(''ledger_account_id'',v_from_clear,''branch_id'',COALESCE(v_cashbox.branch_id,v_sender.branch_id),');
  v_def := replace(v_def,'''branch_id'',COALESCE(v_sender.branch_id,v_broker.branch_id)','''branch_id'',COALESCE(v_cashbox.branch_id,v_sender.branch_id,v_broker.branch_id)');
  v_def := replace(v_def,'''details'',jsonb_build_object(''operation'',''BROKER_REMITTANCE'',''from_usd_rate'',p_from_usd_rate,','''details'',jsonb_build_object(''operation'',''BROKER_REMITTANCE'',''payment_method'',CASE WHEN p_cashbox_id IS NULL THEN ''BALANCE'' ELSE ''CASH'' END,''cashbox_id'',p_cashbox_id,''from_usd_rate'',p_from_usd_rate,');
  IF v_def=v_old OR position('record_broker_remittance_cash' in v_def)=0 OR position('v_cash_ledger' in v_def)=0 OR position('استلام نقد الحوالة في صندوق الشركة' in v_def)=0 OR position('payment_method' in v_def)=0 THEN
    RAISE EXCEPTION 'Remittance cash-function transformation failed; no function was changed';
  END IF;
  EXECUTE v_def;
END $$;
