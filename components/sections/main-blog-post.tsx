import type { SectionProps } from './registry';

// sections/main-blog-post.liquid: the store has no blog articles in the catalogue export, so this renders nothing.
// TODO(backend): render the article once the new backend provides blog data.
export default function MainBlogPost(_props: SectionProps) {
  return null;
}
