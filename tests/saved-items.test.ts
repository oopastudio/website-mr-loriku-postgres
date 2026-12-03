import { describe, expect, it } from 'vitest';
import { cleanSaved, SAVED_MAX } from '@/modules/portal/saved';

describe('saved items kept with the account', () => {
  it('keeps well-formed entries once each, newest first', () => {
    const item = { handle: 'polo', title: 'Polo', url: '/products/polo', image: 'https://cdn.example/p.jpg', price: '$12.00' };
    expect(cleanSaved([item, { ...item, title: 'dup' }, null, 'x', { title: 'no handle' }])).toEqual([item]);
  });

  it('drops links off the site and images that are not https', () => {
    const [i] = cleanSaved([{ handle: 'a', url: 'https://evil.example/', image: 'javascript:alert(1)' }]);
    expect(i).toMatchObject({ url: '', image: '' });
    const [j] = cleanSaved([{ handle: 'b', url: '//evil.example/x', image: '/img/b.jpg' }]);
    expect(j).toMatchObject({ url: '', image: '/img/b.jpg' });
  });

  it('caps the list', () => {
    expect(cleanSaved(Array.from({ length: 100 }, (_, n) => ({ handle: `h${n}` })))).toHaveLength(SAVED_MAX);
    expect(cleanSaved('not a list')).toEqual([]);
  });
});
