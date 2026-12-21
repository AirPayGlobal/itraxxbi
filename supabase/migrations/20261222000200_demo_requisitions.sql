-- Sample payment requisitions for the demo dataset, one in each stage, so the demo logins have
-- something to look at. Only runs where the demo profiles exist.

do $$
declare
  ok boolean := exists (select 1 from public.profiles where id = 'd0000000-0000-0000-0000-000000000004' and is_demo);
  anna   uuid := 'd0000000-0000-0000-0000-000000000001';
  petrus uuid := 'd0000000-0000-0000-0000-000000000002';
  johan  uuid := 'd0000000-0000-0000-0000-000000000004';
  selma  uuid := 'd0000000-0000-0000-0000-000000000005';
  hr     uuid := 'd0000000-0000-0000-0000-000000000008';
  r1 uuid := 'de000000-0000-4000-8000-000000000001';
  r2 uuid := 'de000000-0000-4000-8000-000000000002';
  r3 uuid := 'de000000-0000-4000-8000-000000000003';
  r4 uuid := 'de000000-0000-4000-8000-000000000004';
  r5 uuid := 'de000000-0000-4000-8000-000000000005';
begin
  if not ok or exists (select 1 from public.requisitions where id = r1) then
    return;
  end if;
  if not exists (select 1 from public.profiles where id = hr) then
    hr := anna;
  end if;

  insert into public.requisitions (id, requested_by_id, department, title, purpose, category, payee_name, payee_bank_name,
    payee_account_number, payee_branch_code, payee_reference, payment_method, needed_by, status, submitted_at,
    decided_by_id, decided_at, decision_note, paid_by_id, paid_at, payment_date, payment_reference, created_at, is_demo)
  values
    (r1, petrus, 'Installations', 'GPS tracker installation kits – Okahandja fleet',
     'Client signed for 12 additional units. Two quotes compared; Namib Electronics is cheaper and can deliver this week.',
     'EQUIPMENT', 'Namib Electronics CC (Demo)', 'FNB Namibia', '62000123456', '280172', 'QUO-4471', 'EFT',
     current_date + 5, 'SUBMITTED', now() - interval '1 day', null, null, null, null, null, null, null, now() - interval '2 days', true),
    (r2, johan, 'Sales', 'Fuel reimbursement – Swakopmund client visits',
     'Own vehicle used for three client site visits (slips attached).',
     'STAFF_REIMBURSEMENT', 'Johan van Wyk (Demo)', 'Bank Windhoek', '8001234567', '481972', 'Fuel Nov', 'EFT',
     null, 'PAID', now() - interval '12 days', hr, now() - interval '11 days', 'In line with the travel policy.',
     hr, now() - interval '9 days', current_date - 9, 'BW-TRF-77120', now() - interval '13 days', true),
    (r3, anna, 'Administration', 'Office printer toner & paper',
     'Monthly stationery restock for the Windhoek office.',
     'SUPPLIES', 'Office Mart Namibia (Demo)', 'Standard Bank', '060012345', '087373', 'INV-2291', 'EFT',
     current_date + 3, 'APPROVED', now() - interval '3 days', hr, now() - interval '2 days', null,
     null, null, null, null, now() - interval '4 days', true),
    (r4, selma, 'Operations', 'Team lunch after stock count',
     null, 'OTHER', 'Joe''s Beerhouse (Demo)', null, null, null, null, 'CARD',
     null, 'REJECTED', now() - interval '6 days', hr, now() - interval '5 days', 'Not budgeted this quarter – please include it in the Q1 staff welfare budget.',
     null, null, null, null, now() - interval '6 days', true),
    (r5, johan, 'Sales', 'Laptop battery replacement',
     'Battery no longer holds charge for site visits.', 'REPAIRS', 'Computer Doctor (Demo)', null, null, null, null, 'EFT',
     null, 'DRAFT', null, null, null, null, null, null, null, null, now() - interval '1 hour', true);

  insert into public.requisition_lines (requisition_id, position, description, quantity, unit_price, is_demo) values
    (r1, 0, 'Teltonika FMC130 tracker', 12, 1150.00, true),
    (r1, 1, 'Installation harness & relay kit', 12, 185.00, true),
    (r1, 2, 'Delivery', 1, 250.00, true),
    (r2, 0, 'Windhoek – Swakopmund return (712 km @ N$4.62/km)', 1, 3289.44, true),
    (r2, 1, 'Toll and parking', 1, 120.00, true),
    (r3, 0, 'HP 59A toner cartridge', 3, 1395.00, true),
    (r3, 1, 'A4 copy paper (box of 5 reams)', 4, 389.90, true),
    (r4, 0, 'Lunch for 9 staff', 9, 210.00, true),
    (r5, 0, 'Replacement battery – Dell Latitude 5420', 1, 1650.00, true);

  -- The creation events were written by the insert trigger; add the rest of each story.
  insert into public.requisition_events (requisition_id, actor_id, action, note, created_at, is_demo) values
    (r1, petrus, 'SUBMITTED', null, now() - interval '1 day', true),
    (r2, johan, 'SUBMITTED', null, now() - interval '12 days', true),
    (r2, hr, 'APPROVED', 'In line with the travel policy.', now() - interval '11 days', true),
    (r2, hr, 'PAID', 'Paid ' || to_char(current_date - 9, 'DD Mon YYYY') || ', ref BW-TRF-77120', now() - interval '9 days', true),
    (r3, anna, 'SUBMITTED', null, now() - interval '3 days', true),
    (r3, hr, 'APPROVED', null, now() - interval '2 days', true),
    (r4, selma, 'SUBMITTED', null, now() - interval '6 days', true),
    (r4, hr, 'REJECTED', 'Not budgeted this quarter – please include it in the Q1 staff welfare budget.', now() - interval '5 days', true);

  -- Back-date the automatic creation events to match.
  alter table public.requisition_events disable trigger requisition_events_append_only;
  update public.requisition_events e set created_at = r.created_at, actor_id = r.requested_by_id
    from public.requisitions r
   where e.requisition_id = r.id and e.action = 'CREATED' and r.id in (r1, r2, r3, r4, r5);
  alter table public.requisition_events enable trigger requisition_events_append_only;
end $$;
