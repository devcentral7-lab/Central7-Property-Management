-- Legacy contains genuine buyer/rental-wanted records. Do not silently turn them into sales.
-- Run as a separate committed metadata step before importing rows using these values.
alter type public.opportunity_type add value if not exists 'Buy';
alter type public.opportunity_type add value if not exists 'Rent Wanted';
