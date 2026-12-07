import { cleanLine } from './account';
import type { ForumType } from './forum';
import { type ForumInput, slugify } from './moderation';

export function readForumForm(form: FormData): ForumInput {
  const name = cleanLine(form.get('name'));
  const slugValue = cleanLine(form.get('slug')).toLowerCase();
  const raceDate = cleanLine(form.get('race_date'));
  return {
    name,
    slug: slugValue || slugify(name),
    description: cleanLine(form.get('description')),
    type: cleanLine(form.get('type')) as ForumType,
    race_date: raceDate || null,
  };
}
