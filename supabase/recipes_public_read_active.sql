-- Migration: stop the public from reading soft-deleted and pending recipes.
-- Run this in the Supabase SQL Editor (Dashboard > SQL Editor > New query).
--
-- BEFORE: the public read policy was `using (true)`, so anyone holding the
-- (public) anon key could query soft-deleted recipes, their delete_reason, and
-- agent-submitted recipes still waiting for review.
--
-- AFTER: the public sees only published, non-deleted recipes. The owner still
-- sees everything through the existing owner "for all" policy, and the agent
-- API uses the service_role key, which bypasses RLS.

-- Both names have been used for the public read policy over time; drop both.
drop policy if exists "public read recipes" on public.recipes;
drop policy if exists "recipes public read" on public.recipes;

create policy "recipes public read" on public.recipes
  for select
  using (deleted_at is null and status = 'published');

-- Notes on deleted or pending recipes are hidden from the public as well.
drop policy if exists "public read recipe notes" on public.recipe_notes;
create policy "public read recipe notes"
  on public.recipe_notes for select
  using (
    exists (
      select 1 from public.recipes r
      where r.id = recipe_id
        and r.deleted_at is null
        and r.status = 'published'
    )
  );
