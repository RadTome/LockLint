// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CheckoutSuccessPage } from '../src/pages/CheckoutSuccessPage';

function stubFetch(data: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => data,
    })) as unknown as typeof fetch,
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('checkout success', () => {
  it('claims the session and shows the key once', async () => {
    stubFetch({
      licenseKey: 'msafe_returned_key_1234567890',
      plan: 'pro',
      keyPrefix: 'msafe_return...',
      message: 'Save this API key now.',
    });
    renderAt('/checkout/success?session_id=cs_test_1');
    expect(await screen.findByText(/msafe_returned_key_1234567890/)).toBeInTheDocument();
    expect(screen.getByText('You’re in.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save key to this browser' }));
    expect(screen.getByRole('button', { name: 'Saved to this browser' })).toBeInTheDocument();
    expect(localStorage.getItem('migrasafe.apiKey')).toBe('msafe_returned_key_1234567890');
  });

  it('explains a missing session id', async () => {
    renderAt('/checkout/success');
    expect(await screen.findByText(/Missing checkout session id/)).toBeInTheDocument();
  });

  it('shows the claim error', async () => {
    stubFetch({ error: { code: 'GONE', message: 'This license claim has expired.' } }, 410);
    renderAt('/checkout/success?session_id=cs_expired');
    expect(await screen.findByText('This license claim has expired.')).toBeInTheDocument();
  });
});
