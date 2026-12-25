-- A page may have more than two look-alikes in its book, so the list may now have any length. It still refuses an empty
-- entry, the page itself and a repeated page. A check cannot hold a subquery, and array_to_tsvector keeps one copy of each
-- text, so an equal count means no repeats.
-- This only loosens the rule: apply it before the code that writes longer lists. Older code reads a longer list as no list
-- and compares the whole book. Finished books are not queued again here, because an older worker would take them and mark
-- them finished with short lists.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.scan_page_look_alikes
  drop constraint scan_page_look_alikes_short_list,
  add constraint scan_page_look_alikes_valid_list check (
    array_position(look_alike_ids, null) is null
    and not (page_id = any(look_alike_ids))
    and length(array_to_tsvector(look_alike_ids::text[])) = cardinality(look_alike_ids)
  );

commit;
