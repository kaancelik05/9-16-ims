import { TestBed } from '@angular/core/testing';
import { AsanaApiService } from './asana-api.service';
import { AuthService } from '../auth/auth.service';

describe('AsanaApiService (Admin Board Setup)', () => {
  it('blocks calls when unauthenticated', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { isAuthenticated: () => false } },
      ],
    });
    const api = TestBed.inject(AsanaApiService);
    await expect(api.validatePat()).rejects.toThrow('authenticated session');
  });

  it('invokes asana-proxy for validatePat when authenticated', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { isAuthenticated: () => true } },
      ],
    });
    const api = TestBed.inject(AsanaApiService);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            user: { gid: 'u1', name: 'Admin' },
            workspaces: [{ gid: 'w1', name: '9-16 Agency' }],
            latencyMs: 42,
          },
          error: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await api.validatePat('pat_test');
    expect(res.workspaces[0]?.name).toBe('9-16 Agency');
    expect(fetchSpy).toHaveBeenCalled();
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      action: 'validate-pat',
      pat: 'pat_test',
    });
    fetchSpy.mockRestore();
  });
});
