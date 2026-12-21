-- Sample staff loans for the demo dataset: one being repaid through payroll (its October payslip
-- carries the deduction), one awaiting approval and one declined. Only where the demo profiles exist.

do $$
declare
  ok boolean := exists (select 1 from public.profiles where id = 'd0000000-0000-0000-0000-000000000004' and is_demo);
  petrus uuid := 'd0000000-0000-0000-0000-000000000002';
  johan  uuid := 'd0000000-0000-0000-0000-000000000004';
  selma  uuid := 'd0000000-0000-0000-0000-000000000005';
  hr     uuid := 'd0000000-0000-0000-0000-000000000008';
  l1 uuid := 'df000000-0000-4000-8000-000000000001';
  l2 uuid := 'df000000-0000-4000-8000-000000000002';
  l3 uuid := 'df000000-0000-4000-8000-000000000003';
  slip uuid;
begin
  if not ok or exists (select 1 from public.staff_loans where id = l1) then
    return;
  end if;
  if not exists (select 1 from public.profiles where id = hr) then
    hr := 'd0000000-0000-0000-0000-000000000001';
  end if;

  insert into public.staff_loans (id, number, employee_id, purpose_type, reason, amount_requested, months_requested, principal, months,
    instalment, first_period, consent_at, consent_name, status, decided_by_id, decided_at, decision_note, disbursed_on,
    disbursement_reference, balance, created_at, is_demo)
  values
    (l1, 'DEMO-LOAN-0001', johan, 'EMERGENCY', 'Car gearbox repair – needed to get to client sites.', 6000, 6, 6000, 6,
     1000, '2026-10', '2026-09-18 09:12+02', 'Johan van Wyk', 'ACTIVE', hr, '2026-09-19 14:30+02', null, '2026-09-22', 'BW-TRF-66410',
     6000, '2026-09-18 09:12+02', true),
    (l2, 'DEMO-LOAN-0002', selma, 'STUDY', 'Registration fees for the Diploma in Logistics (NUST).', 2500, 5, null, null,
     null, null, now() - interval '2 days', 'Selma Amutenya', 'PENDING', null, null, null, null, null,
     0, now() - interval '2 days', true),
    (l3, 'DEMO-LOAN-0003', petrus, 'PERSONAL', null, 15000, 12, null, null,
     null, null, '2026-11-02 10:00+02', 'Petrus Nghifikwa', 'REJECTED', hr, '2026-11-03 11:20+02',
     'More than a third of salary over 12 months – please re-apply for a smaller amount.', null, null,
     0, '2026-11-02 10:00+02', true);

  alter table public.staff_loan_events disable trigger staff_loan_events_append_only;
  delete from public.staff_loan_events where loan_id in (l1, l2, l3);
  insert into public.staff_loan_events (loan_id, actor_id, action, note, created_at, is_demo) values
    (l1, johan, 'APPLIED', 'N$ 6,000.00 over 6 months', '2026-09-18 09:12+02', true),
    (l1, hr, 'ACTIVE', 'N$ 6,000.00, N$ 1,000.00 a month from 2026-10', '2026-09-19 14:30+02', true),
    (l2, selma, 'APPLIED', 'N$ 2,500.00 over 5 months', now() - interval '2 days', true),
    (l3, petrus, 'APPLIED', 'N$ 15,000.00 over 12 months', '2026-11-02 10:00+02', true),
    (l3, hr, 'REJECTED', 'More than a third of salary over 12 months – please re-apply for a smaller amount.', '2026-11-03 11:20+02', true);
  alter table public.staff_loan_events enable trigger staff_loan_events_append_only;

  -- Johan's October payslip repays the first instalment (the payslip triggers link it to the loan).
  select id into slip from public.payslips where user_id = johan and period = '2026-10' and is_demo;
  if slip is not null then
    update public.payslips
       set deductions = deductions || '{"staff_loan_repayment": 1000}'::jsonb,
           total_deductions = total_deductions + 1000,
           net_pay = net_pay - 1000,
           meta = coalesce(meta, '{}'::jsonb) || '{"fringe_benefits": {"staff_loan": 60}}'::jsonb
     where id = slip and not (deductions ? 'staff_loan_repayment');
  end if;

  -- The approval and payslip notifications aren't needed for seeded data.
  delete from public.notifications where is_demo and link in ('/loans/' || l1, '/loans/' || l2, '/loans/' || l3);
end $$;
