"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "use-intl/react";
import { Button } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { LibreCorsaLogo } from "@/components/ui/LibreCorsaLogo";
import { inForeignEmbed } from "@/lib/embed";
import { SITE_URL } from "@/lib/site";

const SITE_HOST = new URL(SITE_URL).host;
const IS_OFFICIAL_SITE = new URL(SITE_URL).hostname === "librecorsa.org";

type Where = "pending" | "own" | "embedded";

// Being framed never changes while the page is open
const subscribe = () => () => {};
const where = (): Where => (inForeignEmbed() ? "embedded" : "own");
// The static page decides nothing: the game mounts once the browser has said where it is
const notYet = (): Where => "pending";

/**
 * The game, unless another site holds it in a frame: then a card sends the player to librecorsa.org instead, before
 * any of the game loads (src/lib/embed.ts says why). The game draws nothing in the static page either, so waiting for
 * the browser's answer costs no first paint.
 */
export function OfficialSiteGate({ children }: { children: React.ReactNode }) {
  const state = useSyncExternalStore(subscribe, where, notYet);
  if (state === "pending") return null;
  if (state === "own" || !IS_OFFICIAL_SITE) return <>{children}</>;
  return <EmbeddedNotice />;
}

const EmbeddedNotice: React.FC = () => {
  const t = useTranslations("menu.embedded");
  // The same page, circuit and invite on librecorsa.org. A new tab: the framing page can't be left from inside it
  const href = `${SITE_URL}${location.pathname}${location.search}${location.hash}`;
  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-lc-void text-lc-chalk">
      <div className="relative flex h-full max-w-[760px] flex-col justify-center gap-7 overflow-y-auto pt-[max(3rem,env(safe-area-inset-top))] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[max(3rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(6vw,env(safe-area-inset-right))] sm:pl-[max(6vw,env(safe-area-inset-left))] lg:pl-[max(6rem,env(safe-area-inset-left))] short:gap-4 short:pt-[max(1.5rem,env(safe-area-inset-top))] short:pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <LibreCorsaLogo variant="compact" size="md" />
        <div className="flex flex-col gap-4">
          <h2 className="lc-h1">{t("title", { site: SITE_HOST })}</h2>
          <p className="m-0 max-w-[56ch] text-[16px] leading-[1.55] text-lc-fog">{t("body", { site: SITE_HOST })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button href={href} native target="_blank" rel="noopener" variant="primary" size="lg" icon={<Icon name="externalLink" />}>
            {t("open", { site: SITE_HOST })}
          </Button>
        </div>
      </div>
    </div>
  );
};
