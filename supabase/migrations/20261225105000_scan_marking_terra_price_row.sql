-- Adds the price row that 20261225110000_scan_marking_cheaper_model.sql updates, switched off, as earlier models were.
-- Production already has the row, added by hand before that migration ran, so this changes nothing there. A database built
-- from these files did not have it, and stopped with "The Terra price row is missing".
insert into public.scan_marking_prices(model) values ('openai/gpt-6.1-terra') on conflict (model) do nothing;
