import type { SectionProps } from './registry';

// sections/main-blog.liquid: the store has no blog articles in the catalogue export, so this renders nothing.
// TODO(backend): render the blog's article list once the new backend provides blog data.
export default function MainBlog(_props: SectionProps) {
  return null;
}
