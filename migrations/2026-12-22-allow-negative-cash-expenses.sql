CREATE OR REPLACE FUNCTION public.record_cash_expense(
 p_user_id uuid,p_cashbox_id uuid,p_category text,p_amount numeric,p_currency text,p_description text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
 v_cash_id uuid; v_expense_id uuid; v_entry_id uuid; v_branch_id uuid;
 v_entry_description text;
BEGIN
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'Expense amount must be positive'; END IF;
 IF p_category NOT IN ('SALARIES','RENT','ELECTRICITY','INTERNET','TRANSPORT','HOSPITALITY','OTHER') THEN RAISE EXCEPTION 'Invalid expense category'; END IF;
 PERFORM 1 FROM public.app_users WHERE id=p_user_id AND is_active=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'User is missing or inactive'; END IF;
 SELECT branch_id INTO v_branch_id FROM public.accounts
  WHERE id=p_cashbox_id AND account_type='CASHBOX' AND is_active=true FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cashbox is missing or inactive'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.account_currencies WHERE account_id=p_cashbox_id AND currency_code=p_currency) THEN
  RAISE EXCEPTION 'Currency is not enabled for this cashbox';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=p_currency AND is_active=true) THEN
  RAISE EXCEPTION 'Currency is missing or inactive';
 END IF;
 v_cash_id:=public.ensure_operation_ledger(p_cashbox_id,p_currency,'CASH');
 INSERT INTO public.ledger_accounts(code,name_ar,category,currency_code)
 VALUES('EXP-'||p_category||'-'||p_currency,
  CASE p_category WHEN 'SALARIES' THEN 'مصروف رواتب' WHEN 'RENT' THEN 'مصروف إيجار'
   WHEN 'ELECTRICITY' THEN 'مصروف كهرباء' WHEN 'INTERNET' THEN 'مصروف إنترنت'
   WHEN 'TRANSPORT' THEN 'مصروف نقل' WHEN 'HOSPITALITY' THEN 'مصروف ضيافة' ELSE 'مصروفات أخرى' END||' '||p_currency,
  'EXPENSE',p_currency)
 ON CONFLICT(code) DO UPDATE SET is_active=true RETURNING id INTO v_expense_id;
 v_entry_description:=COALESCE(NULLIF(trim(p_description),''),'مصروف يومي');
 INSERT INTO public.journal_entries(entry_type,description,created_by)
 VALUES('EXPENSE',v_entry_description,p_user_id) RETURNING id INTO v_entry_id;
 INSERT INTO public.journal_lines(entry_id,line_no,ledger_account_id,branch_id,currency_code,debit_amount,credit_amount,memo)
 VALUES(v_entry_id,1,v_expense_id,v_branch_id,p_currency,p_amount,0,v_entry_description),
       (v_entry_id,2,v_cash_id,v_branch_id,p_currency,0,p_amount,v_entry_description);
 INSERT INTO public.expenses(journal_entry_id,branch_id,paid_from_account,category,amount,currency_code,description,created_by)
 VALUES(v_entry_id,v_branch_id,p_cashbox_id,p_category,p_amount,p_currency,v_entry_description,p_user_id);
 PERFORM public.post_journal_entry(v_entry_id,p_user_id);
 RETURN v_entry_id;
END; $$;