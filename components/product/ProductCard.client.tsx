'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useCart, type CartLine } from '@/lib/cart';
import { installSavedButtons } from '@/components/saved/saved-store';

// Client behaviour of the product card (Horizon assets/product-card.js, slideshow.js, quick-add.js):
// - card gallery: second image on hover (previewImage/resetImage), arrows step through the slides
// - quick add: "Add" puts the only variant in the cart, "Choose" opens the product page
//   (the theme opens a quick-add modal with the full variant picker; here the product page does that job)
// - heart buttons (.ml-save) use the shared delegated handler from components/saved

type Props = {
  className: string;
  style: CSSProperties;
  productId: number;
  imageRatio: string;
  hoverPreview: boolean;
  children: ReactNode;
};

function visibleSlides(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('slideshow-slide')).filter((s) => !s.hidden);
}

function showSlide(root: HTMLElement, target: HTMLElement, position: number, instant = false) {
  const scroller = root.querySelector<HTMLElement>('slideshow-slides');
  if (!scroller) return;
  root.querySelectorAll<HTMLElement>('slideshow-slide').forEach((s) => s.setAttribute('aria-hidden', String(s !== target)));
  const img = target.querySelector('img');
  if (img && img.loading === 'lazy') img.loading = 'eager';
  // Hidden (other colour) slides are display:none, so visible slides sit one scroller-width apart
  scroller.scrollTo({ left: position * scroller.clientWidth, behavior: instant ? 'instant' : 'smooth' });
}

export function CardGallery({ className, style, productId, imageRatio, hoverPreview, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const index = useRef(0);

  useEffect(() => {
    installSavedButtons();
  }, []);

  const go = (step: number, instant = false) => {
    const root = ref.current;
    if (!root) return;
    const slides = visibleSlides(root);
    if (slides.length < 2) return;
    index.current = (index.current + step + slides.length) % slides.length;
    showSlide(root, slides[index.current], index.current, instant);
    root.querySelector('slideshow-component')?.setAttribute('actioned', '');
  };

  return (
    <div
      ref={ref}
      className={className}
      style={style}
      data-product-id={productId}
      data-view-transition-to-main-product=""
      data-image-ratio={imageRatio}
      onPointerEnter={(e) => {
        if (!hoverPreview || e.pointerType !== 'mouse' || index.current !== 0) return;
        go(1, true);
      }}
      onPointerLeave={(e) => {
        if (!hoverPreview || e.pointerType !== 'mouse' || index.current === 0) return;
        go(-index.current, true);
      }}
      onClick={(e) => {
        const control = (e.target as Element).closest('.slideshow-control');
        if (!control) return;
        e.preventDefault();
        e.stopPropagation();
        go(control.classList.contains('slideshow-control--previous') ? -1 : 1);
      }}
    >
      {children}
    </div>
  );
}

export function QuickAddAddButton({ line, children }: { line: Omit<CartLine, 'quantity' | 'key'>; children: ReactNode }) {
  const { add } = useCart();
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const t = window.setTimeout(() => setAdded(false), 2000);
    return () => window.clearTimeout(t);
  }, [added]);
  return (
    <button
      type="submit"
      name="add"
      className="button quick-add__button quick-add__button--add add-to-cart-button"
      data-added={added ? 'true' : undefined}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        add(line, 1);
        setAdded(true);
      }}
    >
      {children}
    </button>
  );
}

export function QuickAddChooseButton({ href, children }: { href: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <button
      className="button quick-add__button quick-add__button--choose add-to-cart-button"
      name="add"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        router.push(href);
      }}
    >
      {children}
    </button>
  );
}
