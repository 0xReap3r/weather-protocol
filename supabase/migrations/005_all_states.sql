-- Phase 19 (Dec 4, 2026): StormFront covers all 50 states and DC, so neighbor reports are accepted
-- anywhere in them (was Texas only, migration 003). The box runs from Hawaii (~19°N) to northern
-- Alaska (~71.5°N) and from the Aleutians to Maine; Alaska's westernmost Aleutians sit past 180°,
-- where longitudes turn positive. (004 is reserved for the "Unusual activity" incidents table on its
-- own branch.) Run once in the Supabase SQL Editor.
alter table public.reports drop constraint if exists reports_cell_lat_check;
alter table public.reports drop constraint if exists reports_cell_lng_check;
alter table public.reports add constraint reports_cell_lat_check check (cell_lat between 18.5 and 71.6);
alter table public.reports add constraint reports_cell_lng_check check ((cell_lng between -180.0 and -66.5) or (cell_lng between 172.0 and 180.0));
