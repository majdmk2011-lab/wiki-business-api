-- Pending physical cash transfers between company cashboxes.
CREATE TABLE IF NOT EXISTS public.cash_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_cashbox_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  to_cashbox_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  transit_wallet_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  currency_code varchar NOT NULL REFERENCES public.currencies(code) ON DELETE RESTRICT,
  sent_amount numeric(24,8) NOT NULL CHECK (sent_amount > 0),
  received_amount numeric(24,8) NOT NULL DEFAULT 0 CHECK (received_amount >= 0 AND received_amount <= sent_amount),
  carrier_name varchar(120) NOT NULL CHECK (length(btrim(carrier_name)) > 0),
  description text,
  status varchar(20) NOT NULL DEFAULT 'IN_TRANSIT' CHECK (status IN ('IN_TRANSIT','PARTIAL','RECEIVED')),
  dispatch_entry_id uuid NOT NULL REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  dispatched_by uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_cashbox_id <> to_cashbox_id)
);
CREATE TABLE IF NOT EXISTS public.cash_transfer_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.cash_transfers(id) ON DELETE RESTRICT,
  received_amount numeric(24,8) NOT NULL CHECK (received_amount > 0),
  received_by uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  received_at timestamptz NOT NULL DEFAULT now(),
  journal_entry_id uuid NOT NULL REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  note text
);
CREATE INDEX IF NOT EXISTS cash_transfers_incoming_idx ON public.cash_transfers(to_cashbox_id,status,dispatched_at DESC);
CREATE INDEX IF NOT EXISTS cash_transfers_outgoing_idx ON public.cash_transfers(from_cashbox_id,dispatched_at DESC);
CREATE INDEX IF NOT EXISTS cash_transfer_receipts_transfer_idx ON public.cash_transfer_receipts(transfer_id,received_at);

CREATE OR REPLACE FUNCTION public.dispatch_cash_transfer(
 p_user_id uuid,p_from_cashbox_id uuid,p_to_cashbox_id uuid,p_currency text,
 p_amount numeric,p_carrier_name text,p_description text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $function$
DECLARE
 v_from public.accounts%ROWTYPE; v_to public.accounts%ROWTYPE;
 v_wallet uuid; v_ledger uuid; v_balance numeric; v_entry uuid; v_transfer uuid; v_minor integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_users WHERE id=p_user_id AND is_active) THEN RAISE EXCEPTION 'المستخدم غير فعال'; END IF;
 IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'المبلغ المرسل يجب أن يكون أكبر من صفر'; END IF;
 IF p_from_cashbox_id=p_to_cashbox_id THEN RAISE EXCEPTION 'يجب اختيار صندوقين مختلفين'; END IF;
 IF NULLIF(btrim(p_carrier_name),'') IS NULL OR length(btrim(p_carrier_name))>120 THEN RAISE EXCEPTION 'اسم ناقل الأموال مطلوب وبحد أقصى 120 حرفاً'; END IF;
 IF p_currency NOT IN ('USD','EUR','SYP') THEN RAISE EXCEPTION 'العملة غير مدعومة للتحويل الداخلي'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_from_cashbox_id::text||':'||p_currency,0));
 SELECT * INTO v_from FROM public.accounts WHERE id=p_from_cashbox_id AND is_active FOR UPDATE;
 SELECT * INTO v_to FROM public.accounts WHERE id=p_to_cashbox_id AND is_active FOR UPDATE;
 IF v_from.id IS NULL OR v_from.account_type<>'CASHBOX' THEN RAISE EXCEPTION 'الصندوق المرسل غير صالح'; END IF;
 IF v_to.id IS NULL OR v_to.account_type<>'CASHBOX' THEN RAISE EXCEPTION 'الصندوق المستلم غير صالح'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.account_currencies ac JOIN public.currencies c ON c.code=ac.currency_code AND c.is_active WHERE ac.account_id=p_from_cashbox_id AND ac.currency_code=p_currency)
 OR NOT EXISTS(SELECT 1 FROM public.account_currencies ac JOIN public.currencies c ON c.code=ac.currency_code AND c.is_active WHERE ac.account_id=p_to_cashbox_id AND ac.currency_code=p_currency)
 THEN RAISE EXCEPTION 'العملة غير مضافة إلى أحد الصندوقين'; END IF;
 SELECT minor_units INTO v_minor FROM public.currencies WHERE code=p_currency AND is_active;
 IF length(split_part(p_amount::text,'.',2))>v_minor THEN RAISE EXCEPTION 'عدد الخانات العشرية يتجاوز دقة العملة'; END IF;
 INSERT INTO public.accounts(account_code,name,account_type,branch_id,created_by,is_active)
 VALUES('SYS-CASH-TRANSIT','أموال بالطريق بين الصناديق','WALLET',NULL,p_user_id,true)
 ON CONFLICT(account_code) DO UPDATE SET is_active=true RETURNING id INTO v_wallet;
 INSERT INTO public.account_currencies(account_id,currency_code,added_by)
 VALUES(v_wallet,p_currency,p_user_id) ON CONFLICT(account_id,currency_code) DO NOTHING;
 v_ledger:=public.ensure_operation_ledger(p_from_cashbox_id,p_currency,'CASH');
 SELECT COALESCE(sum(jl.debit_amount-jl.credit_amount),0) INTO v_balance
 FROM public.journal_lines jl WHERE jl.ledger_account_id=v_ledger AND jl.currency_code=p_currency;
 IF v_balance+0.00000001<p_amount THEN RAISE EXCEPTION 'رصيد الصندوق غير كافٍ؛ المتاح % والمطلوب %',v_balance,p_amount; END IF;
 v_entry:=public.record_internal_cash_transfer(
  p_user_id,p_from_cashbox_id,v_wallet,p_amount,p_currency,
  'تسليم أموال بالطريق إلى '||v_to.name||' · الناقل: '||btrim(p_carrier_name)||
  CASE WHEN NULLIF(btrim(p_description),'') IS NULL THEN '' ELSE ' · '||btrim(p_description) END
 );
 INSERT INTO public.cash_transfers(from_cashbox_id,to_cashbox_id,transit_wallet_id,currency_code,sent_amount,carrier_name,description,dispatch_entry_id,dispatched_by)
 VALUES(p_from_cashbox_id,p_to_cashbox_id,v_wallet,p_currency,p_amount,btrim(p_carrier_name),NULLIF(btrim(p_description),''),v_entry,p_user_id)
 RETURNING id INTO v_transfer;
 RETURN v_transfer;
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_cash_transfer(
 p_user_id uuid,p_transfer_id uuid,p_received_amount numeric,p_note text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $function$
DECLARE
 v_transfer public.cash_transfers%ROWTYPE; v_to public.accounts%ROWTYPE;
 v_entry uuid; v_remaining numeric;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_users WHERE id=p_user_id AND is_active) THEN RAISE EXCEPTION 'المستخدم غير فعال'; END IF;
 IF p_received_amount IS NULL OR p_received_amount<=0 THEN RAISE EXCEPTION 'المبلغ المستلم يجب أن يكون أكبر من صفر'; END IF;
 SELECT * INTO v_transfer FROM public.cash_transfers WHERE id=p_transfer_id FOR UPDATE;
 IF v_transfer.id IS NULL THEN RAISE EXCEPTION 'التحويل غير موجود'; END IF;
 IF v_transfer.status='RECEIVED' THEN RAISE EXCEPTION 'تم استلام كامل التحويل مسبقاً'; END IF;
 v_remaining:=v_transfer.sent_amount-v_transfer.received_amount;
 IF p_received_amount>v_remaining+0.00000001 THEN RAISE EXCEPTION 'المبلغ المستلم أكبر من المبلغ المتبقي؛ المتبقي %',v_remaining; END IF;
 SELECT * INTO v_to FROM public.accounts WHERE id=v_transfer.to_cashbox_id AND is_active FOR UPDATE;
 IF v_to.id IS NULL OR v_to.account_type<>'CASHBOX' THEN RAISE EXCEPTION 'الصندوق المستلم غير متاح'; END IF;
 v_entry:=public.record_internal_cash_transfer(
  p_user_id,v_transfer.transit_wallet_id,v_transfer.to_cashbox_id,p_received_amount,v_transfer.currency_code,
  'استلام تحويل نقدي من '||(SELECT name FROM public.accounts WHERE id=v_transfer.from_cashbox_id)||
  ' · الناقل: '||v_transfer.carrier_name||
  CASE WHEN NULLIF(btrim(p_note),'') IS NULL THEN '' ELSE ' · '||btrim(p_note) END
 );
 INSERT INTO public.cash_transfer_receipts(transfer_id,received_amount,received_by,journal_entry_id,note)
 VALUES(p_transfer_id,p_received_amount,p_user_id,v_entry,NULLIF(btrim(p_note),''));
 UPDATE public.cash_transfers
 SET received_amount=received_amount+p_received_amount,
     status=CASE WHEN received_amount+p_received_amount>=sent_amount-0.00000001 THEN 'RECEIVED' ELSE 'PARTIAL' END,
     updated_at=now()
 WHERE id=p_transfer_id;
 RETURN v_entry;
END;
$function$;

-- Do not require opening inventory for this internal transit wallet.
CREATE OR REPLACE FUNCTION public.activate_fiat_inventory(p_user_id uuid,p_reason text)
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE v_missing text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_users WHERE id=p_user_id AND role='MANAGER' AND is_active) THEN RAISE EXCEPTION 'Only an active manager can activate fiat inventory'; END IF;
 IF NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'سبب التفعيل مطلوب'; END IF;
 SELECT string_agg(a.name||' · '||ac.currency_code,'، ' ORDER BY a.name,ac.currency_code) INTO v_missing
 FROM public.accounts a JOIN public.account_currencies ac ON ac.account_id=a.id
 JOIN public.currencies c ON c.code=ac.currency_code AND c.is_active
 WHERE a.is_active AND a.account_type IN ('CASHBOX','WALLET')
 AND COALESCE(a.account_code,'')<>'SYS-CASH-TRANSIT'
 AND ac.currency_code IN ('USD','EUR','SYP')
 AND NOT EXISTS(SELECT 1 FROM public.fiat_inventory_movements m WHERE m.account_id=a.id AND m.currency_code=ac.currency_code AND m.movement_type='OPENING');
 IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'لم تُدخل الأرصدة الافتتاحية لكل العملات المفعلة في الصناديق والمحافظ: %',v_missing; END IF;
 UPDATE public.fiat_inventory_settings SET is_active=true,activated_at=now(),activated_by=p_user_id,activation_reason=btrim(p_reason) WHERE id=true;
 INSERT INTO public.audit_log(actor_user_id,entity_type,entity_id,action,reason,after_data)
 VALUES(p_user_id,'FIAT_INVENTORY',p_user_id,'ACTIVATED',btrim(p_reason),jsonb_build_object('activated_at',now()));
END;
$function$;
