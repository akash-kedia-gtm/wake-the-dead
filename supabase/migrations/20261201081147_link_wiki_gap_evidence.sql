-- Render evidence as navigable wiki references in open and verified gaps.
create function wtd.gap_source_links(sources jsonb)
returns text
language sql stable
security invoker
set search_path = ''
as $$
  select string_agg('[' || ltrim(ref, '/') || '](/' || ltrim(ref, '/') || ')', ' · ' order by position)
  from jsonb_array_elements_text(case when jsonb_typeof(sources) = 'array' then sources else '[]'::jsonb end)
    with ordinality as entry(ref, position)
  where ref ~ '^/?(wiki/|raw/|company-brain[.]md)[a-z0-9./#-]*$'
    and ref not like '%..%';
$$;

revoke all on function wtd.gap_source_links(jsonb) from public, anon, authenticated;
grant execute on function wtd.gap_source_links(jsonb) to service_role;

create or replace function wtd.refresh_gaps_file()
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into wtd.wiki(path, body)
  select 'wiki/gaps.md', jsonb_build_object(
    'markdown', '# Wiki gaps' || E'\n\n' || '[Wiki index](/wiki/index.md)' || E'\n\n' ||
      coalesce(string_agg(
        '## ' || id || E'\n\n' ||
        case when verification is null then 'Open' else 'Resolved' end || ' · ' ||
        to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' || E'\n\n' ||
        '> Question — ' || regexp_replace(report->>'question', '[[:space:]]+', ' ', 'g') || E'\n\n' ||
        '> Reported answer — ' || regexp_replace(report->>'answer', '[[:space:]]+', ' ', 'g') ||
        coalesce(E'\n\n> Expected answer — ' || regexp_replace(report->>'expectedAnswer', '[[:space:]]+', ' ', 'g'), '') ||
        coalesce(E'\n\n> Feedback — ' || regexp_replace(report->>'note', '[[:space:]]+', ' ', 'g'), '') ||
        coalesce(E'\n\nReported sources — ' || wtd.gap_source_links(report->'sources'), '') ||
        coalesce(E'\n\nVerified answer — ' || regexp_replace(verification->>'answer', '[[:space:]]+', ' ', 'g') ||
          coalesce(E'\n\nEvidence — ' || wtd.gap_source_links(verification->'sources'), '') ||
          E'\n\nVerified in [run history](/wiki/threads/run-history.md#run-' || (verification->>'runId') || ')', ''),
        E'\n\n' order by created_at, id
      ), 'No incorrect answers have been reported.'),
    'open', count(*) filter (where verification is null),
    'resolved', count(*) filter (where verification is not null)
  )
  from wtd.wiki_gaps
  on conflict (path) do update set body = excluded.body, updated_at = now();
$$;

revoke all on function wtd.refresh_gaps_file() from public, anon, authenticated;
grant execute on function wtd.refresh_gaps_file() to service_role;
select wtd.refresh_gaps_file();
