import { describe, expect, it } from 'vitest';
import { RULES } from '@locklint/engine';
import { PRERENDER_ROUTES, renderRoute } from '../src/prerender';

describe('prerender', () => {
  it('covers every page and rule with unique paths', () => {
    const paths = PRERENDER_ROUTES.map((route) => route.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(expect.arrayContaining(['/', '/analyzer', '/rules', '/docs', '/privacy', '/terms']));
    expect(paths).toContain(`/rules/${RULES[0]!.slug}`);
    expect(paths).toHaveLength(6 + RULES.length);
  });

  it('renders real markup for the main pages', () => {
    expect(renderRoute('/analyzer')).toContain('Migration analyzer');
    expect(renderRoute('/docs')).toContain('Everything, in one page.');
    expect(renderRoute('/rules')).toContain('ways a migration can hurt you');
    expect(renderRoute(`/rules/${RULES[0]!.slug}`)).toContain(RULES[0]!.title);
    expect(renderRoute('/')).toContain('Ship Postgres migrations');
  });
});
