// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import { AppRoutes } from '../src/App';

const PAGES = [
  ['landing', '/'],
  ['analyzer', '/analyzer'],
  ['rules', '/rules'],
  ['docs', '/docs'],
] as const;

beforeEach(() => {
  document.documentElement.lang = 'en';
});

afterEach(cleanup);

describe.each(PAGES)('a11y: %s', (_name, path) => {
  it('has no axe violations', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    const results = await axe.run(container, {
      rules: {
        // jsdom has no layout engine, so axe cannot compute rendered contrast.
        'color-contrast': { enabled: false },
      },
    });
    expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  }, 20000);
});
