// The theme's markup uses custom elements (<product-card>, <slideshow-component>, ...) that its CSS targets.
// Allow any hyphenated tag in JSX with ordinary HTML attributes.
import 'react';

declare module 'react' {
   
  namespace JSX {
    interface IntrinsicElements {
      [tag: `${string}-${string}`]: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & Record<string, unknown>;
    }
  }
}
