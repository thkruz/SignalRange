import { Mock, vi } from 'vitest';
import { EventBus } from '../../src/events/event-bus';
import { selectionProgressCache } from '../../src/user-account/selection-progress-cache';

// Create shared mock for Router using vi.hoisted()
const { mockNavigate, mockRouter } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockRouter: {
    navigate: vi.fn(),
    getCurrentPath: vi.fn(() => '/campaigns'),
  },
}));

// Mock dependencies before imports
vi.mock('../../src/events/event-bus');

vi.mock('../../src/engine/utils/query-selector', () => ({
  qs: vi.fn(),
}));

vi.mock('../../src/logging/logger', () => ({
  Logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../src/router', () => ({
  Router: {
    getInstance: vi.fn(() => mockRouter),
  },
  NavigationOptions: {},
}));

vi.mock('../../src/app', () => ({
  App: {
    authReady: Promise.resolve(),
  },
}));

vi.mock('../../src/campaigns/campaign-manager', () => ({
  CampaignManager: {
    getInstance: vi.fn(() => ({
      getAllCampaigns: vi.fn(() => [
        {
          id: 'nats',
          title: 'North Atlantic Teleport Services',
          subtitle: 'Introduction to SATCOM',
          description: 'Test campaign',
          difficulty: 'beginner',
          totalDuration: '2 hours',
          imageUrl: 'nats/image.jpg',
          campaignType: 'Training',
          scenarios: [{ id: 'scenario1', title: 'First mission', number: 1 }],
          isDisabled: false,
        },
        {
          id: 'disabled-campaign',
          title: 'Coming Soon Campaign',
          subtitle: 'Disabled',
          description: 'Not available yet',
          difficulty: 'advanced',
          totalDuration: '4 hours',
          imageUrl: 'disabled/image.jpg',
          campaignType: 'Training',
          scenarios: [],
          isDisabled: true,
        },
      ]),
      getCampaignProgress: vi.fn(() => ({
        completedScenarios: [],
        totalScenarios: 1,
        completionPercentage: 0,
        isCompleted: false,
      })),
      getCompletedCampaigns: vi.fn(() => []),
      isCampaignLocked: vi.fn(() => false),
      getNextPrerequisiteScenarioForCampaign: vi.fn(() => undefined),
    })),
  },
}));

vi.mock('../../src/user-account/auth', () => ({
  Auth: {
    isLoggedIn: vi.fn(() => Promise.resolve(false)),
  },
}));

vi.mock('../../src/user-account/user-data-service', () => ({
  getUserDataService: vi.fn(() => ({
    getAllScenariosProgress: vi.fn(() => Promise.resolve({ scenarios: [] })),
  })),
}));

vi.mock('../../src/scenarios/sandbox', () => ({
  sandboxData: {
    title: 'Sandbox',
    subtitle: 'Free Play Mode',
    description: 'Experiment freely',
    imageUrl: 'sandbox.jpg',
  },
}));

vi.mock('../../src/utils/asset-url', () => ({
  getAssetUrl: vi.fn((path: string) => path),
}));

vi.mock('../../src/pages/base-page', () => {
  return {
    BasePage: class {
      protected dom_: HTMLElement | null = null;
      protected html_ = '';
      protected navigationOptions_ = {};
      protected progressSaveManager_ = null;

      protected init_(rootElementId: string, mode: string): void {
        const root = global.document.getElementById(rootElementId);
        if (root && this.html_) {
          const temp = global.document.createElement('div');
          temp.innerHTML = this.html_;
          if (mode === 'add') {
            while (temp.firstChild) {
              root.appendChild(temp.firstChild);
            }
          } else {
            root.innerHTML = this.html_;
          }
          this.dom_ = root.lastElementChild as HTMLElement;
        }
        // Call addEventListeners_ like the real BaseElement does
        this.addEventListeners_();
      }

      show(): void {
        if (this.dom_) {
          this.dom_.style.display = 'flex';
        }
      }

      hide(): void {
        if (this.dom_) {
          this.dom_.style.display = 'none';
        }
      }

      // Abstract method to be overridden by subclasses
      protected addEventListeners_(): void {}
      protected initProgressSaveManager_(): void {}
      protected disposeProgressSaveManager_(): void {}
      protected async initializeObjectivesAndDialogs_(): Promise<void> {}
    },
  };
});

vi.mock('../../src/pages/layout/body/body', () => ({
  Body: {
    containerId: 'body-content-container',
  },
}));

// Import after mocks
import { CampaignManager } from '../../src/campaigns/campaign-manager';
import { qs } from '../../src/engine/utils/query-selector';
import { CampaignSelectionPage } from '../../src/pages/campaign-selection';
import { Router } from '../../src/router';
import { Auth } from '../../src/user-account/auth';
import { getUserDataService } from '../../src/user-account/user-data-service';

// Setup qs mock to use actual DOM
const mockQs = qs as Mock;
mockQs.mockImplementation((selector: string, parent?: Element) => {
  const root = parent || global.document;
  return root.querySelector(selector);
});

describe('CampaignSelectionPage', () => {
  let bodyContainer: HTMLElement;
  let mockEventBus: { on: Mock; off: Mock; emit: Mock };

  beforeEach(() => {
    vi.clearAllMocks();
    selectionProgressCache.invalidate();

    // Reset singleton
    (CampaignSelectionPage as any).instance_ = undefined;

    // Setup mock EventBus
    mockEventBus = {
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
    };
    (EventBus.getInstance as Mock).mockReturnValue(mockEventBus);

    // Setup body container
    bodyContainer = document.createElement('div');
    bodyContainer.id = 'body-content-container';
    document.body.appendChild(bodyContainer);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('singleton pattern', () => {
    it('prefetches the selected campaign and reuses its downloaded data on mission entry', async () => {
      const getProgress = vi.fn(async () => ({ scenarios: [] }));
      const checkpointExists = vi.fn(async () => false);
      (getUserDataService as Mock).mockReturnValue({ getAllScenariosProgress: getProgress, checkpointExists });
      const page = CampaignSelectionPage.getInstance();
      page.show();
      await vi.waitFor(() => expect(checkpointExists).toHaveBeenCalledWith('scenario1'));
      await selectionProgressCache.getProgress();
      await selectionProgressCache.getCheckpoint('scenario1');
      expect(getProgress).toHaveBeenCalledTimes(1);
      expect(checkpointExists).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(document.querySelector('#campaign-selection-page')?.classList.contains('is-loading')).toBe(false));
      const button = document.querySelector<HTMLButtonElement>('#campaign-continue')!;
      expect(button.hidden).toBe(false);
      expect(button.textContent).toContain('Continue campaign');
      button.click();
      expect(mockRouter.navigate).toHaveBeenCalledWith('/campaigns/nats/scenarios/scenario1', undefined);
    });

    it('should return same instance with getInstance()', () => {
      const page1 = CampaignSelectionPage.getInstance();
      const page2 = CampaignSelectionPage.getInstance();
      expect(page1).toBe(page2);
    });

    it('should create instance on first getInstance() call', () => {
      const page = CampaignSelectionPage.getInstance();
      expect(page).toBeInstanceOf(CampaignSelectionPage);
    });
  });

  describe('page id', () => {
    it('should have correct id', () => {
      const page = CampaignSelectionPage.getInstance();
      expect(page.id).toBe('campaign-selection-page');
    });
  });

  describe('HTML rendering', () => {
    beforeEach(() => {
      CampaignSelectionPage.getInstance();
    });

    it('should render campaign-selection-page container', () => {
      const container = document.querySelector('#campaign-selection-page');
      expect(container).not.toBeNull();
    });

    it('should render header with title', () => {
      const header = document.querySelector('.campaign-selection-header h1');
      expect(header).not.toBeNull();
      expect(header?.textContent).toBe('Campaigns');
    });

    it('should render the campaign subtitle in the briefing', () => {
      const subtitle = document.querySelector('#campaign-detail .campaign-subtitle');
      expect(subtitle).not.toBeNull();
    });

    it('should render campaign grid', () => {
      const grid = document.querySelector('.campaign-grid');
      expect(grid).not.toBeNull();
    });

    it('should render campaign cards', () => {
      const cards = document.querySelectorAll('.campaign-card');
      expect(cards.length).toBeGreaterThan(0);
    });

    it('should render login warning element', () => {
      const warning = document.querySelector('.login-warning');
      expect(warning).not.toBeNull();
    });
  });

  describe('campaign cards', () => {
    beforeEach(() => {
      CampaignSelectionPage.getInstance();
    });

    it('should render campaign title', () => {
      const title = document.querySelector('.campaign-title');
      expect(title?.textContent).toContain('North Atlantic Teleport Services');
    });

    it('should render campaign badges', () => {
      const badges = document.querySelector('.campaign-badges');
      expect(badges).not.toBeNull();
    });

    it('should render difficulty badge', () => {
      const difficultyBadge = document.querySelector('.badge.difficulty-beginner');
      expect(difficultyBadge).not.toBeNull();
    });

    it('should render duration badge', () => {
      const durationBadge = document.querySelector('.badge.duration');
      expect(durationBadge).not.toBeNull();
    });

    it('should render campaign description', () => {
      const description = document.querySelector('.campaign-description');
      expect(description).not.toBeNull();
    });

    it('should render campaign info items', () => {
      const infoItems = document.querySelectorAll('.campaign-info-item');
      expect(infoItems.length).toBeGreaterThan(0);
    });
  });

  describe('disabled campaigns', () => {
    beforeEach(() => {
      CampaignSelectionPage.getInstance();
    });

    it('should add disabled class to disabled campaigns', () => {
      const disabledCard = document.querySelector('.campaign-card.disabled');
      expect(disabledCard).not.toBeNull();
    });

    it('should render under construction banner for disabled campaigns', () => {
      const banner = document.querySelector('.under-construction-banner');
      expect(banner).not.toBeNull();
      expect(banner?.textContent).toContain('Under construction');
    });
  });

  describe('sandbox card', () => {
    beforeEach(() => {
      CampaignSelectionPage.getInstance();
    });

    it.skip('should render sandbox card', () => {
      // Skip: sandbox no longer has a special .sandbox-card class
      // It's rendered as a regular campaign card
      const sandboxCard = document.querySelector('.sandbox-card');
      expect(sandboxCard).not.toBeNull();
    });

    it.skip('should mark sandbox as disabled', () => {
      // Skip: sandbox is no longer disabled (isDisabled: false)
      const sandboxCard = document.querySelector('.sandbox-card');
      expect(sandboxCard?.classList.contains('disabled')).toBe(true);
    });

    it.skip('should render sandbox badge', () => {
      // Skip: sandbox badge rendering has changed
      const sandboxBadge = document.querySelector('.badge.special');
      expect(sandboxBadge).not.toBeNull();
      expect(sandboxBadge?.textContent).toContain('Sandbox');
    });
  });

  describe('campaign click handling', () => {
    let page: CampaignSelectionPage;

    beforeEach(() => {
      page = CampaignSelectionPage.getInstance();
    });

    it('selects a campaign without navigating, then enters only on the explicit action', () => {
      const row = document.querySelector('.campaign-card:not(.disabled)') as HTMLButtonElement;
      row.click();
      expect(row.getAttribute('aria-pressed')).toBe('true');
      expect(mockRouter.navigate).not.toHaveBeenCalled();
      (document.querySelector('#campaign-detail .selection-primary') as HTMLButtonElement).click();
      expect(mockRouter.navigate).toHaveBeenCalledWith('/campaigns/nats');
    });

    it('previews an unavailable campaign but disables its launch action', () => {
      const row = document.querySelector('.campaign-card.disabled') as HTMLButtonElement;
      row.click();
      expect(document.querySelector('#campaign-detail h2')?.textContent).toBe('Coming Soon Campaign');
      expect((document.querySelector('#campaign-detail .selection-primary') as HTMLButtonElement).disabled).toBe(true);
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });

    it('should not navigate when clicking disabled card', () => {
      // Disabled cards should not have click handlers attached
      const disabledCard = document.querySelector('.campaign-card.disabled') as HTMLElement;
      disabledCard?.click();

      // Since disabled cards don't have click listeners, navigate should not be called
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });
  });

  describe('user data loading', () => {
    it('should have auth mock available', () => {
      // Verify the auth mock is set up correctly
      expect(Auth.isLoggedIn).toBeDefined();
      expect(typeof Auth.isLoggedIn).toBe('function');
    });

    it('should have user data service mock available', () => {
      // Verify the user data service mock is set up correctly
      const service = getUserDataService();
      expect(service).toBeDefined();
      expect(service.getAllScenariosProgress).toBeDefined();
    });
  });

  describe('show', () => {
    it('should be callable without error', () => {
      const page = CampaignSelectionPage.getInstance();
      expect(() => page.show()).not.toThrow();
    });
  });

  describe('campaign progress display', () => {
    it('should show progress banner for in-progress campaigns', async () => {
      const mockGetProgress = vi.fn(() => ({
        completedScenarios: [{ id: 'scenario1' }],
        totalScenarios: 2,
        completionPercentage: 50,
        isCompleted: false,
      }));

      (CampaignManager.getInstance as Mock).mockReturnValue({
        getAllCampaigns: vi.fn(() => [
          {
            id: 'nats',
            title: 'Test Campaign',
            subtitle: 'Test',
            description: 'Test',
            difficulty: 'beginner',
            totalDuration: '1 hour',
            imageUrl: 'test.jpg',
            campaignType: 'Training',
            scenarios: [{ id: 's1' }, { id: 's2' }],
            isDisabled: false,
          },
        ]),
        getCampaignProgress: mockGetProgress,
        getCompletedCampaigns: vi.fn(() => []),
        isCampaignLocked: vi.fn(() => false),
        getNextPrerequisiteScenarioForCampaign: vi.fn(() => undefined),
      });

      CampaignSelectionPage.getInstance();

      // Wait for render
      await Promise.resolve();

      const progressBanner = document.querySelector('.progress-banner');
      expect(progressBanner).not.toBeNull();
    });

    it('should show completed banner for finished campaigns', async () => {
      const mockGetProgress = vi.fn(() => ({
        completedScenarios: [{ id: 'scenario1' }],
        totalScenarios: 1,
        completionPercentage: 100,
        isCompleted: true,
      }));

      (CampaignManager.getInstance as Mock).mockReturnValue({
        getAllCampaigns: vi.fn(() => [
          {
            id: 'nats',
            title: 'Test Campaign',
            subtitle: 'Test',
            description: 'Test',
            difficulty: 'beginner',
            totalDuration: '1 hour',
            imageUrl: 'test.jpg',
            campaignType: 'Training',
            scenarios: [{ id: 's1' }],
            isDisabled: false,
          },
        ]),
        getCampaignProgress: mockGetProgress,
        getCompletedCampaigns: vi.fn(() => ['nats']),
        isCampaignLocked: vi.fn(() => false),
        getNextPrerequisiteScenarioForCampaign: vi.fn(() => undefined),
      });

      CampaignSelectionPage.getInstance();

      // Wait for render
      await Promise.resolve();

      const completedBanner = document.querySelector('.completed-banner');
      expect(completedBanner).not.toBeNull();
    });
  });

  describe('locked campaigns', () => {
    it('should show locked banner for campaigns with unmet prerequisites', async () => {
      (CampaignManager.getInstance as Mock).mockReturnValue({
        getAllCampaigns: vi.fn(() => [
          {
            id: 'locked-campaign',
            title: 'Locked Campaign',
            subtitle: 'Test',
            description: 'Test',
            difficulty: 'advanced',
            totalDuration: '2 hours',
            imageUrl: 'test.jpg',
            campaignType: 'Training',
            scenarios: [],
            isDisabled: false,
          },
        ]),
        getCampaignProgress: vi.fn(() => ({
          completedScenarios: [],
          totalScenarios: 1,
          completionPercentage: 0,
          isCompleted: false,
        })),
        getCompletedCampaigns: vi.fn(() => []),
        isCampaignLocked: vi.fn(() => true),
        getNextPrerequisiteScenarioForCampaign: vi.fn(() => undefined),
      });

      CampaignSelectionPage.getInstance();

      // Wait for render
      await Promise.resolve();

      const lockedBanner = document.querySelector('.locked-banner');
      expect(lockedBanner).not.toBeNull();
      expect(lockedBanner?.textContent).toContain('Locked');
    });
  });
});
