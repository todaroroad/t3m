import "../../index.css";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { Sidebar, SidebarProvider } from "../../components/ui/sidebar";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";

type RailSnapshot = {
  scopeItems: Array<{ value: string; label: string; pinned?: boolean }>;
  selectedScopeKeys: string[];
  scopeGroups: Array<unknown>;
  projects: Array<{
    id: string;
    environmentId: string;
    workspaceRoot: string;
    pinned?: boolean;
  }>;
  threads: Array<unknown>;
};

type RailBridgeWindow = Window & {
  __t3mProjectRailBridge?: {
    getRailSnapshot: () => RailSnapshot;
    canPinProject?: (value: string) => boolean;
    setProjectPinned?: (value: string, pinned: boolean) => boolean;
  };
  __T3_WEB_ENHANCER_CLEANUP__?: () => void;
};

function withClientFavorites(
  favorites: ReadonlyArray<{ provider: ProviderInstanceId; model: string }>,
): Disposable {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [...favorites],
  });
  return {
    [Symbol.dispose]() {
      __resetClientSettingsPersistenceForTests();
    },
  };
}

function makeProviderSnapshot(
  instanceId: ProviderInstanceId,
  driver: "codex" | "antigravity",
  displayName: string,
) {
  return {
    instanceId,
    driver: ProviderDriverKind.make(driver),
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready" as const,
    auth: { status: "authenticated" as const },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  };
}

describe("ProviderModelPicker initial tab and rail auto-scroll", () => {
  const codex = ProviderInstanceId.make("codex");
  const ag2 = ProviderInstanceId.make("antigravity_2");
  const ag4 = ProviderInstanceId.make("antigravity_4");

  const entries = deriveProviderInstanceEntries([
    makeProviderSnapshot(codex, "codex", "Codex"),
    makeProviderSnapshot(ag2, "antigravity", "第二"),
    makeProviderSnapshot(ag4, "antigravity", "第四"),
  ]);

  const modelOptionsByInstance = new Map([
    [
      codex,
      [
        { slug: "qwen4-35b-a3b", name: "Qwen4-35B-A3B" },
        { slug: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
      ],
    ],
    [ag2, [{ slug: "gemini-4-neon", name: "Gemini Neon" }]],
    [
      ag4,
      [
        { slug: "gemini-4-neon", name: "Gemini Neon" },
        { slug: "gemini-4-helium", name: "Gemini Helium" },
      ],
    ],
  ]);

  it("opens on the active provider tab when another model is favorited but the active model is not", async () => {
    using _favorites = withClientFavorites([{ provider: codex, model: "qwen4-35b-a3b" }]);

    await using _screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={ag4}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={() => {}}
      />,
    );

    await page.getByRole("button", { name: "Choose model" }).click();

    await vi.waitFor(() => {
      const ag4Btn = document.querySelector<HTMLButtonElement>(
        '[data-model-picker-provider="antigravity_4"] button',
      );
      const favBtn = document.querySelector<HTMLButtonElement>(
        '[data-model-picker-provider="favorites"] button',
      );
      expect(ag4Btn?.getAttribute("aria-pressed")).toBe("true");
      expect(favBtn?.getAttribute("aria-pressed")).toBe("false");
    });

    await expect.element(page.getByRole("option", { name: /Gemini Neon/ })).toBeVisible();
  });

  it("opens on favorites when the active instance+model itself is favorited", async () => {
    using _favorites = withClientFavorites([{ provider: codex, model: "qwen4-35b-a3b" }]);

    await using _screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={codex}
        model="qwen4-35b-a3b"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={() => {}}
      />,
    );

    await page.getByRole("button", { name: "Choose model" }).click();

    await vi.waitFor(() => {
      const favBtn = document.querySelector<HTMLButtonElement>(
        '[data-model-picker-provider="favorites"] button',
      );
      const codexBtn = document.querySelector<HTMLButtonElement>(
        '[data-model-picker-provider="codex"] button',
      );
      expect(favBtn?.getAttribute("aria-pressed")).toBe("true");
      expect(codexBtn?.getAttribute("aria-pressed")).toBe("false");
    });

    await expect.element(page.getByRole("option", { name: /Qwen4-35B-A3B/ })).toBeVisible();
  });

  it("scrolls an overflowing lower-ranked active provider icon into the visible rail viewport on open", async () => {
    const manyIds = Array.from({ length: 14 }, (_, idx) =>
      ProviderInstanceId.make(idx === 0 ? "codex" : `antigravity_${idx}`),
    );
    const lastId = manyIds[manyIds.length - 1]!;
    const manyEntries = deriveProviderInstanceEntries(
      manyIds.map((id, idx) =>
        makeProviderSnapshot(id, idx === 0 ? "codex" : "antigravity", `Agent ${idx}`),
      ),
    );
    const manyOptions = new Map(
      manyIds.map((id, idx) => [
        id,
        idx === 0
          ? [{ slug: "qwen4-35b-a3b", name: "Qwen4-35B-A3B" }]
          : [{ slug: "gemini-4-neon", name: `Neon ${idx}` }],
      ]),
    );

    using _favorites = withClientFavorites([{ provider: codex, model: "qwen4-35b-a3b" }]);

    await using _screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={lastId}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={manyEntries}
        modelOptionsByInstance={manyOptions}
        effortColumn={<div data-effort-row>Effort</div>}
        triggerAriaLabel="Choose model"
        onInstanceModelChange={() => {}}
      />,
    );

    await page.getByRole("button", { name: "Choose model" }).click();

    await vi.waitFor(() => {
      const sidebar = document.querySelector<HTMLElement>("[data-model-picker-sidebar]");
      const scrollViewport = sidebar?.querySelector<HTMLElement>(".overflow-y-auto");
      const lastWrapper = sidebar?.querySelector<HTMLElement>(
        `[data-model-picker-provider="${lastId}"]`,
      );
      const lastBtn = lastWrapper?.querySelector<HTMLButtonElement>("button");
      expect(lastBtn?.getAttribute("aria-pressed")).toBe("true");
      expect(scrollViewport).not.toBeNull();
      expect(lastWrapper).not.toBeNull();
      expect(scrollViewport!.scrollHeight).toBeGreaterThan(scrollViewport!.clientHeight);
      expect(scrollViewport!.scrollTop).toBeGreaterThan(0);

      const vpRect = scrollViewport!.getBoundingClientRect();
      const itemRect = lastWrapper!.getBoundingClientRect();
      expect(itemRect.top).toBeGreaterThanOrEqual(vpRect.top - 2);
      expect(itemRect.bottom).toBeLessThanOrEqual(vpRect.bottom + 2);
    });
  });
});

describe("t3m-enhancer left rail trays, collapse/expand, drag-to-pin, and dark/light themes", () => {
  const win = window as RailBridgeWindow;

  function withEnhancerCleanup(onExtraDispose?: () => void): Disposable {
    return {
      [Symbol.dispose]() {
        win.__T3_WEB_ENHANCER_CLEANUP__?.();
        delete win.__T3_WEB_ENHANCER_CLEANUP__;
        delete win.__t3mProjectRailBridge;
        document.getElementById("t3m-enhancer-v410-style")?.remove();
        document.getElementById("t3-project-rail")?.remove();
        document.getElementById("t3-rail-drop-line")?.remove();
        document.getElementById("t3-rail-drag-ghost")?.remove();
        document.documentElement.classList.remove("dark");
        localStorage.removeItem("t3m:rail-section-collapse:v1");
        localStorage.removeItem("t3m:thread-favorites:v1");
        localStorage.removeItem("t3m:project-rail-order:v1");
        onExtraDispose?.();
      },
    };
  }

  async function bootEnhancerOnRealSidebar(
    snapshot: RailSnapshot,
    onSetPinned?: (value: string, pinned: boolean) => void,
  ) {
    win.__t3mProjectRailBridge = {
      getRailSnapshot: () => snapshot,
      canPinProject: () => true,
      setProjectPinned: (value, pinned) => {
        for (const item of snapshot.scopeItems) {
          if (item.value === value) item.pinned = pinned;
        }
        onSetPinned?.(value, pinned);
        return true;
      },
    };

    const res = await fetch("/t3m/t3m-enhancer.js");
    expect(res.ok).toBe(true);
    const code = await res.text();
    const runEnhancer = new Function(code);
    runEnhancer();

    await vi.waitFor(() => {
      expect(document.getElementById("t3-project-rail")).not.toBeNull();
    });
  }

  it("supports real mouse click collapse/re-expand, cross-zone dragAndDrop to pin (expanded & collapsed), reveal auto-expand, and dark/light themes on real Sidebar", async () => {
    await page.viewport(1280, 800);
    localStorage.setItem(
      "t3m:thread-favorites:v1",
      JSON.stringify([
        { id: "fav-1", name: "记忆信息", icon: "star", color: "amber", threads: [] },
        { id: "fav-2", name: "待办", icon: "flame", color: "indigo", threads: [] },
      ]),
    );

    const snapshot: RailSnapshot = {
      scopeItems: [
        { value: "all", label: "所有项目" },
        { value: "proj-pin-1", label: "总控制台", pinned: true },
        { value: "proj-pin-2", label: "AI 工作箱", pinned: true },
        { value: "proj-reg-1", label: "软件网站", pinned: false },
        { value: "proj-reg-2", label: "抖音视频", pinned: false },
      ],
      selectedScopeKeys: ["proj-pin-1"],
      scopeGroups: [],
      projects: [
        { id: "p1", environmentId: "env-1", workspaceRoot: "C:\\p\\console", pinned: true },
        { id: "p2", environmentId: "env-1", workspaceRoot: "C:\\p\\ai-box", pinned: true },
        { id: "p3", environmentId: "env-1", workspaceRoot: "C:\\p\\web", pinned: false },
        { id: "p4", environmentId: "env-1", workspaceRoot: "C:\\p\\video", pinned: false },
      ],
      threads: [],
    };

    const pinCalls: Array<{ value: string; pinned: boolean }> = [];

    await using _screen = await render(
      <div style={{ width: "360px", height: "720px", position: "relative" }}>
        <SidebarProvider defaultOpen>
          <Sidebar>
            <div style={{ padding: 12 }}>Sidebar body</div>
          </Sidebar>
        </SidebarProvider>
      </div>,
    );
    using _cleanup = withEnhancerCleanup();

    document.documentElement.classList.add("dark");
    await bootEnhancerOnRealSidebar(snapshot, (value, pinned) => {
      pinCalls.push({ value, pinned });
    });

    const rail = document.getElementById("t3-project-rail")!;
    const favTray = rail.querySelector<HTMLElement>(".t3-rail-tray--fav")!;
    const favPill = rail.querySelector<HTMLButtonElement>(".t3-rail-sec-pill--fav")!;
    const favList = rail.querySelector<HTMLElement>(".t3-rail-favs-list")!;
    const pinTray = rail.querySelector<HTMLElement>(".t3-rail-tray--pin")!;
    const pinPill = rail.querySelector<HTMLButtonElement>(".t3-rail-sec-pill--pin")!;
    const pinList = rail.querySelector<HTMLElement>(".t3-rail-pin-list")!;
    const regHead = rail.querySelector<HTMLElement>(".t3-rail-reg-head")!;
    const regList = rail.querySelector<HTMLElement>(".t3-rail-reg-list")!;

    // 1. Dark & Light theme real computed styling verification (Version C matte micro-islands, zero left vertical bars)
    const favDot = favPill.querySelector<HTMLElement>(".t3-rail-sec-dot--fav") ?? null;
    const pinDot = pinPill.querySelector<HTMLElement>(".t3-rail-sec-dot--pin") ?? null;
    expect(favDot).toBeInstanceOf(HTMLElement);
    expect(pinDot).toBeInstanceOf(HTMLElement);
    for (const mode of ["dark", "light"] as const) {
      document.documentElement.classList.toggle("dark", mode === "dark");
      const favTrayStyle = getComputedStyle(favTray);
      const pinTrayStyle = getComputedStyle(pinTray);
      const favPillStyle = getComputedStyle(favPill);
      const pinPillStyle = getComputedStyle(pinPill);
      expect(favTrayStyle.boxShadow).not.toBe("none");
      expect(pinTrayStyle.boxShadow).not.toBe("none");
      expect(favPillStyle.color).not.toBe(favPillStyle.backgroundColor);
      expect(pinPillStyle.color).not.toBe(pinPillStyle.backgroundColor);
      // Zero left vertical bar occlusion on pinned island & active island buttons
      expect(getComputedStyle(pinTray, "::before").content).toBe("none");
      const activePinBtn = pinList.querySelector<HTMLElement>('button[aria-selected="true"]');
      expect(activePinBtn).toBeInstanceOf(HTMLElement);
      expect(getComputedStyle(activePinBtn!, "::before").content).toBe("none");
      const trayRect = pinTray.getBoundingClientRect();
      const btnRect = activePinBtn!.getBoundingClientRect();
      expect(btnRect.left).toBeGreaterThanOrEqual(trayRect.left + 2);
      expect(btnRect.right).toBeLessThanOrEqual(trayRect.right - 2);
    }
    document.documentElement.classList.add("dark");

    // 2. Shape differentiation: circular favorites vs squircle projects
    const favIconWrap = favList.querySelector<HTMLElement>(".t3-rail-icon-wrap")!;
    const projIconWrap = regList.querySelector<HTMLElement>(".t3-rail-icon-wrap")!;
    expect(getComputedStyle(favIconWrap).borderRadius).toBe("999px");
    expect(getComputedStyle(projIconWrap).borderRadius).toBe("8px");
    expect(regHead.hidden).toBe(false);

    // 3. Collapse AND re-expand Favorites via real Playwright mouse click + persistence check
    await userEvent.click(favPill);
    await vi.waitFor(() => {
      expect(favTray.getAttribute("data-collapsed")).toBe("1");
      expect(getComputedStyle(favList).display).toBe("none");
    });
    expect(JSON.parse(localStorage.getItem("t3m:rail-section-collapse:v1") || "{}")).toEqual({
      favs: true,
      pinned: false,
    });
    await userEvent.click(favPill);
    await vi.waitFor(() => {
      expect(favTray.getAttribute("data-collapsed")).toBe("0");
      expect(getComputedStyle(favList).display).toBe("flex");
    });
    expect(JSON.parse(localStorage.getItem("t3m:rail-section-collapse:v1") || "{}")).toEqual({
      favs: false,
      pinned: false,
    });

    // 4. Real Playwright mouse cross-zone dragAndDrop to pin when pinned tray is EXPANDED
    const reg1Btn = regList.querySelector<HTMLElement>('button[data-rail-value="proj-reg-1"]')!;
    const pinFirstBtn = pinList.querySelector<HTMLElement>('button[data-rail-value="proj-pin-1"]')!;
    await userEvent.dragAndDrop(reg1Btn, pinFirstBtn, { steps: 10 });
    await vi.waitFor(() => {
      expect(pinCalls).toContainEqual({ value: "proj-reg-1", pinned: true });
      expect(
        pinList.querySelector('button[data-rail-value="proj-reg-1"][data-rail-pinned="1"]'),
      ).not.toBeNull();
    });

    // 5. Collapse Pinned tray (contains active proj-pin-1), then dragAndDrop proj-reg-2 onto collapsed tray -> auto-expand + pin
    await userEvent.click(pinPill);
    await vi.waitFor(() => {
      expect(pinTray.getAttribute("data-collapsed")).toBe("1");
      expect(pinPill.getAttribute("data-has-active")).toBe("1");
      expect(getComputedStyle(pinList).display).toBe("none");
    });

    const reg2Btn = regList.querySelector<HTMLElement>('button[data-rail-value="proj-reg-2"]')!;
    await userEvent.dragAndDrop(reg2Btn, pinPill, { steps: 10 });
    await vi.waitFor(() => {
      expect(pinCalls).toContainEqual({ value: "proj-reg-2", pinned: true });
      expect(pinTray.getAttribute("data-collapsed")).toBe("0");
      expect(getComputedStyle(pinList).display).toBe("flex");
      expect(
        pinList.querySelector('button[data-rail-value="proj-reg-2"][data-rail-pinned="1"]'),
      ).not.toBeNull();
    });

    // 6. Collapse Pinned again and verify reveal auto-expands
    await userEvent.click(pinPill);
    await vi.waitFor(() => {
      expect(pinTray.getAttribute("data-collapsed")).toBe("1");
    });
    window.dispatchEvent(
      new CustomEvent("t3m:reveal-rail-project", { detail: { projectKey: "proj-pin-2" } }),
    );
    await vi.waitFor(() => {
      expect(pinTray.getAttribute("data-collapsed")).toBe("0");
      expect(getComputedStyle(pinList).display).toBe("flex");
    });
  });

  it("completely hides the pinned tray when there are zero pinned projects", async () => {
    const snapshot: RailSnapshot = {
      scopeItems: [
        { value: "all", label: "所有项目" },
        { value: "proj-reg-1", label: "软件网站", pinned: false },
      ],
      selectedScopeKeys: ["all"],
      scopeGroups: [],
      projects: [{ id: "p3", environmentId: "env-1", workspaceRoot: "C:\\p\\web", pinned: false }],
      threads: [],
    };

    await using _screen = await render(
      <div style={{ width: "360px", height: "720px", position: "relative" }}>
        <SidebarProvider defaultOpen>
          <Sidebar>
            <div style={{ padding: 12 }}>Sidebar body</div>
          </Sidebar>
        </SidebarProvider>
      </div>,
    );
    using _cleanup = withEnhancerCleanup();

    await bootEnhancerOnRealSidebar(snapshot);

    const pinTray = document.querySelector<HTMLElement>("#t3-project-rail .t3-rail-tray--pin")!;
    expect(pinTray.hidden).toBe(true);
    expect(getComputedStyle(pinTray).display).toBe("none");
  });
});
