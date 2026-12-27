-- Remove Drop from new change-request choices, preserving historic records/statuses.
update public.app_settings
set value = value - 'Drop', updated_at = now()
where key = 'status_change_options' and value ? 'Drop';
