-- Commit enum additions before the workflow migration uses them.
alter type public.ikman_republish_item_status add value if not exists 'approved_by_admin';
alter type public.ikman_republish_item_status add value if not exists 'declined_by_admin';
