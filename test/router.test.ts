import { vi } from 'vitest';
import { CampaignManager } from '../src/campaigns/campaign-manager';
import { EventBus } from '../src/events/event-bus';
import { Events } from '../src/events/events';
import { PluginManager } from '../src/plugins/plugin-manager';
import { decodeExperimentCode, Router } from '../src/router';

// Mock dependencies
vi.mock('../src/campaigns/campaign-manager', () => ({
  CampaignManager: {
    getInstance: vi.fn(() => ({
      registerCampaign: vi.fn(),
      // The router reads chromeVariant off the campaign to tag <body>. The
      // campaign data is mocked away here, so no campaign has one and the
      // router takes its 'standard' fallback - which is the path worth
      // exercising anyway (a campaign that declares no variant).
      getCampaign: vi.fn((id: string) => (id === 'nats' ? {} : undefined)),
      getCampaignForScenario: vi.fn(() => undefined),
    })),
  },
}));

// The mission code is here already, so a mission route builds at once
vi.mock('../src/mission-runtime', async () => {
  const runtime = {
    ...(await import('../src/scenario-manager')),
    ...(await import('../src/simulation/simulation-manager')),
    ...(await import('../src/pages/mission-control/mission-control-page')),
    ...(await import('../src/pages/sandbox-page')),
  };
  return { missionRuntime: () => runtime, loadMissionRuntime: async () => runtime };
});

const scenarios = vi.hoisted(() => ['1', '2', '3', 'scenario1', 'watch1'].map((id) => ({ id, title: id, imageUrl: 'x.png' })));
vi.mock('../src/campaigns/scenario-list', () => ({ SCENARIOS: scenarios }));

vi.mock('../src/pages/campaign-selection', () => ({
  CampaignSelectionPage: {
    getInstance: vi.fn(() => ({
      show: vi.fn(),
      hide: vi.fn(),
    })),
  },
}));

vi.mock('../src/pages/scenario-selection', () => ({
  ScenarioSelectionPage: {
    getInstance: vi.fn(() => ({
      show: vi.fn(),
      hide: vi.fn(),
      setCampaign: vi.fn(),
    })),
  },
}));

vi.mock('../src/pages/sandbox-page', () => ({
  SandboxPage: {
    create: vi.fn(),
    getInstance: vi.fn(() => ({
      show: vi.fn(),
      hide: vi.fn(),
    })),
  },
}));

vi.mock('../src/pages/mission-control/mission-control-page', () => ({
  MissionControlPage: {
    create: vi.fn(),
    getInstance: vi.fn(() => ({
      show: vi.fn(),
      hide: vi.fn(),
    })),
  },
}));

vi.mock('../src/pages/layout/header/header', () => ({
  Header: {
    getInstance: vi.fn(() => ({
      makeSmall: vi.fn(),
    })),
  },
}));

vi.mock('../src/pages/layout/footer/footer', () => ({
  Footer: {
    getInstance: vi.fn(() => ({
      makeSmall: vi.fn(),
    })),
  },
}));

vi.mock('../src/graphics/graphics-check', () => ({ checkGraphics: () => 'hardware', acceptsSlowGraphics: () => false }));
vi.mock('../src/scenario-manager', () => ({
  ScenarioManager: {
    getInstance: vi.fn(() => ({
      scenario: null,
      data: {},
    })),
  },
}));

vi.mock('../src/simulation/simulation-manager', () => ({
  SimulationManager: {
    destroy: vi.fn(),
  },
}));

describe('Router', () => {
  let router: Router;
  let pushStateSpy: SpyInstance;

  beforeEach(() => {
    // Reset singletons
    Router.destroy();
    EventBus.destroy();
    // Routing is tested without plugins; the real manifest loads builtin plugins asynchronously
    PluginManager.destroy();
    PluginManager.getInstance().setManifest([]);

    // Set initial URL
    window.history.pushState({}, '', '/');

    // Spy on pushState to track navigation calls
    pushStateSpy = vi.spyOn(window.history, 'pushState');

    router = Router.getInstance();
  });

  afterEach(() => {
    pushStateSpy.mockRestore();
    Router.destroy();
    EventBus.destroy();
  });

  describe('getInstance', () => {
    it('should return a singleton instance', () => {
      const instance1 = Router.getInstance();
      const instance2 = Router.getInstance();

      expect(instance1).toBe(instance2);
    });
  });

  describe('getCurrentPath', () => {
    it('should return the current path', () => {
      const path = router.getCurrentPath();

      expect(typeof path).toBe('string');
    });
  });

  describe('navigate', () => {
    it('should update browser history', () => {
      router.navigate('/sandbox');

      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/sandbox');
    });

    it('should accept navigation options', () => {
      const options = { continueFromCheckpoint: true };

      router.navigate('/sandbox', options);

      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/sandbox');
    });

    it('should update currentPath after navigation', () => {
      router.navigate('/sandbox');

      expect(router.getCurrentPath()).toBe('/sandbox');
    });
  });

  describe('body classes', () => {
    /**
     * The chrome variant is what makes two campaigns feel like the same
     * system. It reaches CSS only through this class, so the tagging is worth
     * asserting: a wrong or stale class silently renders the wrong console.
     */
    const mockActiveCampaign = (campaign: unknown): void => {
      vi.mocked(CampaignManager.getInstance).mockReturnValue({
        registerCampaign: vi.fn(),
        getCampaignForScenario: vi.fn(() => undefined),
        getCampaign: vi.fn(() => campaign),
      } as unknown as ReturnType<typeof CampaignManager.getInstance>);
    };

    it('should tag the campaign and its chrome variant', () => {
      mockActiveCampaign({ id: 'ccs', chromeVariant: 'astro' });

      router.navigate('/campaigns/ccs');

      expect(document.body.classList.contains('campaign-ccs')).toBe(true);
      expect(document.body.classList.contains('chrome-astro')).toBe(true);
    });

    it('should fall back to standard chrome when the campaign declares no variant', () => {
      mockActiveCampaign({ id: 'nats' });

      router.navigate('/campaigns/nats');

      expect(document.body.classList.contains('chrome-standard')).toBe(true);
    });

    it('should drop the previous campaign and chrome classes on navigation', () => {
      mockActiveCampaign({ id: 'ccs', chromeVariant: 'astro' });
      router.navigate('/campaigns/ccs');

      mockActiveCampaign({ id: 'nats', chromeVariant: 'standard' });
      router.navigate('/campaigns/nats');

      expect(document.body.classList.contains('campaign-ccs')).toBe(false);
      expect(document.body.classList.contains('chrome-astro')).toBe(false);
      expect(document.body.classList.contains('chrome-standard')).toBe(true);
    });

    it('should carry no campaign or chrome class outside a campaign route', () => {
      mockActiveCampaign({ id: 'ccs', chromeVariant: 'astro' });
      router.navigate('/campaigns/ccs');

      router.navigate('/sandbox');

      expect([...document.body.classList].some((c) => c.startsWith('campaign-'))).toBe(false);
      expect([...document.body.classList].some((c) => c.startsWith('chrome-'))).toBe(false);
    });
  });

  describe('unknown route redirect', () => {
    it('should redirect /student to root path', () => {
      router.navigate('/student');

      // Should have called pushState twice: once for /student, then for /
      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/student');
      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/');
      expect(router.getCurrentPath()).toBe('/');
    });

    it('should redirect /invalid-path to root path', () => {
      router.navigate('/invalid-path');

      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/');
      expect(router.getCurrentPath()).toBe('/');
    });

    it('should redirect /foo/bar/baz to root path', () => {
      router.navigate('/foo/bar/baz');

      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/');
      expect(router.getCurrentPath()).toBe('/');
    });

    it('should redirect /instructor to root path', () => {
      router.navigate('/instructor');

      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/');
      expect(router.getCurrentPath()).toBe('/');
    });

    it('should redirect /login to root path', () => {
      router.navigate('/login');

      expect(pushStateSpy).toHaveBeenCalledWith({}, '', '/');
      expect(router.getCurrentPath()).toBe('/');
    });
  });

  describe('valid routes should not redirect', () => {
    it('should stay on root path', () => {
      router.navigate('/');

      expect(router.getCurrentPath()).toBe('/');
      // pushState called only once for the navigation
      expect(pushStateSpy).toHaveBeenCalledTimes(1);
    });

    it('should stay on /sandbox', () => {
      router.navigate('/sandbox');

      expect(router.getCurrentPath()).toBe('/sandbox');
      expect(pushStateSpy).toHaveBeenCalledTimes(1);
    });

    it('should stay on /mission-control', () => {
      router.navigate('/mission-control');

      expect(router.getCurrentPath()).toBe('/mission-control');
      expect(pushStateSpy).toHaveBeenCalledTimes(1);
    });

    it('should stay on valid campaign path', () => {
      router.navigate('/campaigns/nats');

      expect(router.getCurrentPath()).toBe('/campaigns/nats');
      expect(pushStateSpy).toHaveBeenCalledTimes(1);
    });

    it('should stay on valid scenario path', () => {
      router.navigate('/campaigns/nats/scenarios/scenario1');

      expect(router.getCurrentPath()).toBe('/campaigns/nats/scenarios/scenario1');
      expect(pushStateSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('an address without a mission', () => {
    const notice = (): string => document.querySelector('#selection-notice p')?.textContent ?? '';
    beforeEach(() => {
      vi.mocked(CampaignManager.getInstance).mockReturnValue({
        getCampaignForScenario: () => undefined,
        getCampaign: (id: string) => (id === 'nats' ? {} : undefined),
      } as unknown as CampaignManager);
    });

    it.each(['/scenarios/1', '/scenarios/2', '/scenarios/3'])('shows the NATS missions for the old address %s', (path) => {
      router.navigate(path);
      expect(router.getCurrentPath()).toBe('/campaigns/nats');
      expect(notice()).toContain('older version');
    });

    it('shows the missions of the campaign, says why and removes the startup screen', async () => {
      document.body.innerHTML = '<div id="startup-screen"></div>';
      router.navigate('/campaigns/nats/scenarios/no-such-mission');
      expect(router.getCurrentPath()).toBe('/campaigns/nats');
      expect(window.location.pathname).toBe('/campaigns/nats');
      expect(notice()).toContain('no mission at this address');
      await vi.waitFor(() => expect(document.getElementById('startup-screen')).toBeNull());
    });

    it('shows all campaigns when the campaign is unknown too', () => {
      router.navigate('/campaigns/no-such-campaign/scenarios/x');
      expect(router.getCurrentPath()).toBe('/');
      expect(notice()).not.toBe('');
    });

    it('shows all campaigns, and not every mission there is, for a campaign that is not in this build', () => {
      router.navigate('/campaigns/no-such-campaign');
      expect(router.getCurrentPath()).toBe('/');
      expect(notice()).toContain('no campaign at this address');
    });

    it('opens nothing under construction from a direct link, and says so', () => {
      vi.mocked(CampaignManager.getInstance).mockReturnValue({
        getCampaignForScenario: () => undefined,
        getCampaign: (id: string) => ({ isDisabled: id === 'later' }),
      } as unknown as CampaignManager);
      for (const path of ['/campaigns/later', '/campaigns/later/scenarios/scenario1']) {
        router.navigate(path);
        expect(router.getCurrentPath()).toBe('/');
        expect(notice()).toContain('under construction');
      }
      vi.stubGlobal('__DEV_HOOKS__', false);
      router.navigate('/sandbox');
      vi.stubGlobal('__DEV_HOOKS__', true);
      expect(router.getCurrentPath()).toBe('/');
      expect(notice()).toContain('Free play is under construction');
    });

    it('drops the line with its button and on the next page', () => {
      router.navigate('/scenarios/1');
      document.querySelector<HTMLButtonElement>('#selection-notice button')!.click();
      expect(notice()).toBe('');
      router.navigate('/scenarios/1');
      router.navigate('/sandbox');
      expect(notice()).toBe('');
    });

    it('opens the address after all when a developer signs in', () => {
      router.navigate('/campaigns/nats-pilots/scenarios/later');
      expect(router.getCurrentPath()).toBe('/');
      scenarios.push({ id: 'later', title: 'later', imageUrl: 'x.png' });
      (router as unknown as { reopen_(path: string): void }).reopen_('/campaigns/nats-pilots');
      expect(router.getCurrentPath()).toBe('/campaigns/nats-pilots/scenarios/later');
      scenarios.pop();
    });
  });

  describe('destroy', () => {
    it('should reset the singleton instance', () => {
      const instance1 = Router.getInstance();
      Router.destroy();
      const instance2 = Router.getInstance();

      expect(instance1).not.toBe(instance2);
    });
  });

  describe('extra routes (private edition hook)', () => {
    it('should show a registered route and pass named params', () => {
      const show = vi.fn();
      router.addRoute({ pattern: /^\/author\/(?<campaignId>[^/]+)$/, show });

      router.navigate('/author/nats-eu');

      expect(show).toHaveBeenCalledWith({ campaignId: 'nats-eu' }, '/author/nats-eu');
      expect(router.getCurrentPath()).toBe('/author/nats-eu');
      // No redirect: pushState called once for the navigation itself
      expect(pushStateSpy).toHaveBeenCalledTimes(1);
    });

    it('should emit ROUTE_CHANGED for an extra route', () => {
      const listener = vi.fn();
      EventBus.getInstance().on(Events.ROUTE_CHANGED, listener);
      router.addRoute({ pattern: /^\/author$/, show: vi.fn() });

      router.navigate('/author');

      expect(listener).toHaveBeenCalledWith({ path: '/author' });
    });

    it('should hide an extra route when another route wins', () => {
      const hide = vi.fn();
      router.addRoute({ pattern: /^\/author$/, show: vi.fn(), hide });

      router.navigate('/author');
      router.navigate('/sandbox');

      expect(hide).toHaveBeenCalled();
    });

    it('should still redirect unknown paths when no extra route matches', () => {
      router.addRoute({ pattern: /^\/author$/, show: vi.fn() });

      router.navigate('/nowhere');

      expect(router.getCurrentPath()).toBe('/');
    });
  });
});

describe('decodeExperimentCode', () => {
  it('decodes escapes and passes plain codes through', () => {
    expect(decodeExperimentCode('HTQRV')).toBe('HTQRV');
    expect(decodeExperimentCode('ht%20qrv')).toBe('ht qrv');
  });

  it('returns undefined for a missing code', () => {
    expect(decodeExperimentCode(undefined)).toBeUndefined();
    expect(decodeExperimentCode('')).toBeUndefined();
  });

  it('does not throw on a malformed escape such as %E0', () => {
    expect(() => decodeExperimentCode('%E0')).not.toThrow();
    expect(decodeExperimentCode('%E0')).toBe('%E0');
  });
});
