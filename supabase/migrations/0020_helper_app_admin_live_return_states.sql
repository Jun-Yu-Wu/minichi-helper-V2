do $$
begin
  if to_regclass('helper_app.site_photo_batch_admin_states') is null then
    create table helper_app.site_photo_batch_admin_states (
      batch_id uuid primary key references helper_app.site_photo_batches(id) on delete cascade,
      viewed_at timestamptz,
      viewed_by uuid references auth.users(id) on delete set null,
      flagged_at timestamptz,
      flagged_by uuid references auth.users(id) on delete set null,
      updated_at timestamptz not null default now()
    );

    insert into helper_app.site_photo_batch_admin_states (batch_id, viewed_at)
    select id, now()
    from helper_app.site_photo_batches;
  end if;

  if to_regclass('helper_app.quote_reply_admin_views') is null then
    create table helper_app.quote_reply_admin_views (
      reply_id uuid primary key references helper_app.quote_photo_replies(id) on delete cascade,
      viewed_at timestamptz not null default now(),
      viewed_by uuid references auth.users(id) on delete set null
    );

    insert into helper_app.quote_reply_admin_views (reply_id)
    select id
    from helper_app.quote_photo_replies;
  end if;
end
$$;

alter table helper_app.site_photo_batch_admin_states enable row level security;
alter table helper_app.quote_reply_admin_views enable row level security;
