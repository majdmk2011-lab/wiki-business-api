-- Per-user access to main application sections. New employees have no rows and therefore no section access.
CREATE TABLE IF NOT EXISTS public.app_user_section_permissions (
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  section_key text NOT NULL,
  is_enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, section_key),
  CONSTRAINT app_user_section_permissions_key_check CHECK (section_key IN (
    'branchesSection','currenciesSection','cashOperationSection','expenseSection',
    'reconciliationSection','remittanceSection','transferSection','exchangeSection',
    'accountsManagementSection','addCustomerSection','expenseReportSection','financialReportSection','cashMovementReportSection'
  ))
);
ALTER TABLE public.app_user_section_permissions DROP CONSTRAINT IF EXISTS app_user_section_permissions_key_check;
ALTER TABLE public.app_user_section_permissions ADD CONSTRAINT app_user_section_permissions_key_check CHECK (section_key IN (
  'branchesSection','currenciesSection','cashOperationSection','expenseSection',
  'reconciliationSection','remittanceSection','transferSection','exchangeSection',
  'accountsManagementSection','addCustomerSection','expenseReportSection','financialReportSection','cashMovementReportSection'
));
CREATE INDEX IF NOT EXISTS app_user_section_permissions_user_idx ON public.app_user_section_permissions(user_id);
