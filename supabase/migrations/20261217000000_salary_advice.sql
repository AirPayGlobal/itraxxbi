-- Salary Advice (payslip template) support.
--
-- * employees: ID number, cost code and method of payment, shown on the salary advice.
-- * payslips.meta: extra per-payslip details the template shows that aren't amounts
--   (overtime hours per line, outstanding loan balance).
-- * company_settings: the letterhead printed on payslips. Kept separate from the
--   company profile because payslips are issued by the employing entity
--   (M2M Global Technologies), while invoices go out under the trading brand.
-- * employees: staff can now read only their own HR record; managers/admins (and the
--   read-only viewer) still read all. Salaries, bank details and ID numbers live here.

alter table public.employees
  add column if not exists id_number text,
  add column if not exists cost_code text,
  add column if not exists payment_method text not null default 'EFT';

alter table public.payslips
  add column if not exists meta jsonb not null default '{}'::jsonb;

alter table public.company_settings
  add column if not exists payslip_employer_name text,
  add column if not exists payslip_reg_number text,
  add column if not exists payslip_postal_address text,
  add column if not exists payslip_physical_address text,
  add column if not exists payslip_phone text,
  add column if not exists payslip_fax text,
  add column if not exists payslip_email text,
  add column if not exists payslip_logo_url text;

-- Prefill the letterhead from the payslip template, without overwriting anything already set.
update public.company_settings set
  payslip_employer_name    = coalesce(payslip_employer_name, 'M2M Global Technologies'),
  payslip_reg_number       = coalesce(payslip_reg_number, '2011/0082'),
  payslip_postal_address   = coalesce(payslip_postal_address, E'PO Box 27301\nWindhoek\nNamibia'),
  payslip_physical_address = coalesce(payslip_physical_address, 'No. 2 Jeppe Street, Northern Industrial Area, Windhoek, Namibia'),
  payslip_phone            = coalesce(payslip_phone, '+264811423845'),
  payslip_fax              = coalesce(payslip_fax, '0886552457'),
  payslip_email            = coalesce(payslip_email, 'accounts@itrackerx.co'),
  payslip_logo_url         = coalesce(payslip_logo_url, '/brand/m2m-logo.png')
where id = 'default';

-- Staff read only their own employee record.
drop policy if exists "authenticated read employees" on public.employees;
drop policy if exists "read employees" on public.employees;
create policy "read employees" on public.employees for select to authenticated
  using (
    public.is_active_member()
    and (user_id = public.current_profile_id() or public.is_manager_plus() or public.is_viewer())
  );
