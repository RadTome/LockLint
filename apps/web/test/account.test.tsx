// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountPage } from '../src/pages/AccountPage';

const LICENSE = {
  license: {
    plan: 'pro',
    status: 'active',
    keyPrefix: 'msafe_abc...',
    createdAt: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    usage: { used: 1234, limit: 5000, resetsAt: '2027-01-01T00:00:00.000Z' },
    features: { ciApi: true, policyOverrides: true, maxApiKeys: 1 },
  },
};

function stubFetch(data: unknown, status = 200) {
  const mock = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  })) as unknown as typeof fetch;
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('account page', () => {
  it('loads a license from a pasted key', async () => {
    const mock = stubFetch(LICENSE);
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'msafe_test_key_1234567890' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));

    expect(await screen.findByText('1,234 / 5,000')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'pro' })).toBeInTheDocument();
    expect(localStorage.getItem('migrasafe.apiKey')).toBe('msafe_test_key_1234567890');
    const [url, init] = vi.mocked(mock).mock.calls[0]!;
    expect(String(url)).toBe('/api/license');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer msafe_test_key_1234567890');
  });

  it('auto-loads a stored key', async () => {
    localStorage.setItem('migrasafe.apiKey', 'msafe_stored_key_1234567890');
    stubFetch(LICENSE);
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('1,234 / 5,000')).toBeInTheDocument();
  });

  it('shows the API error for an invalid key', async () => {
    stubFetch({ error: { code: 'UNAUTHORIZED', message: 'Invalid API key.' } }, 401);
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'msafe_bad_key_1234567890' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid API key.');
  });
});
