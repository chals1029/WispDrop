import { useEffect, useRef, useState } from "react";
import type { WispDropController } from "../application/useWispDropController";
import { ClipboardBeamCard } from "./components/ClipboardBeamCard";
import { DropWell } from "./components/DropWell";
import { EngineDrawer } from "./components/EngineDrawer";
import { ErrorBanner } from "./components/ErrorBanner";
import {
  hasStartedWithHash,
  isTourDone,
  OnboardingTour,
} from "./components/OnboardingTour";
import { PairingCard } from "./components/PairingCard";
import { StarPromptToast } from "./components/StarPromptToast";
import { TelemetryBar } from "./components/TelemetryBar";
import { TopBar } from "./components/TopBar";
import { TransferQueue } from "./components/TransferQueue";
import { WispBackdrop } from "./components/WispBackdrop";
import { useTheme } from "./hooks/useTheme";

export function WispDropApp({ controller }: { controller: WispDropController }) {
  const { theme, toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourRestoreFocus, setTourRestoreFocus] = useState(false);
  const [manualExpanded, setManualExpanded] = useState(false);
  const engineTriggerRef = useRef<HTMLButtonElement>(null);
  const tourTriggerRef = useRef<HTMLButtonElement>(null);
  const autoTourCheckedRef = useRef(false);

  const isPaired = controller.session.status === "paired";
  const showQueue = isPaired || controller.transfers.length > 0;
  const hasCompletedAction =
    controller.transfers.some(item => item.status === "verified") ||
    controller.clipboardHistory.length > 0;

  useEffect(() => {
    if (autoTourCheckedRef.current) return;
    if (hasStartedWithHash() || isTourDone()) {
      autoTourCheckedRef.current = true;
      return;
    }
    if (
      controller.session.role === "responder" ||
      controller.session.status === "paired" ||
      controller.session.status === "connecting"
    ) {
      autoTourCheckedRef.current = true;
      return;
    }
    if (
      controller.telemetry.wasmStatus === "ready" &&
      controller.session.role === "initiator" &&
      Boolean(controller.pairLink)
    ) {
      autoTourCheckedRef.current = true;
      setTourRestoreFocus(false);
      setTourOpen(true);
    }
  }, [
    controller.telemetry.wasmStatus,
    controller.session.role,
    controller.session.status,
    controller.pairLink,
  ]);

  const handleStartTour = () => {
    setDrawerOpen(false);
    setTourRestoreFocus(true);
    setTourOpen(true);
  };

  const handleOpenManualFromError = () => {
    setManualExpanded(true);
    void controller.useManual();
  };

  const handleNewPairing = () => {
    setManualExpanded(false);
    void controller.newPairing();
  };

  return (
    <div
      className="relative min-h-[100dvh] w-full overflow-x-clip"
      style={{
        backgroundColor: "var(--bg-canvas)",
        backgroundImage: "var(--ambient-radial)",
        paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))",
      }}
    >
      <WispBackdrop />

      <div className="relative z-10">
        <TopBar
          session={controller.session}
          wasmStatus={controller.telemetry.wasmStatus}
          isTransferring={controller.isTransferring}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenEngine={() => setDrawerOpen(true)}
          onStartTour={handleStartTour}
          onCopyRoom={controller.copy}
          engineTriggerRef={engineTriggerRef}
          tourTriggerRef={tourTriggerRef}
        />

        <main className="mx-auto mt-4 max-w-[1180px] px-4 sm:mt-6 sm:px-6">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-5">
            {/* Column 1: Primary Stage */}
            <div className="flex min-w-0 flex-col gap-4">
              <ErrorBanner
                session={controller.session}
                wasmStatus={controller.telemetry.wasmStatus}
                actionError={controller.actionError}
                onReconnect={() => void controller.reconnect()}
                onOpenManualSdp={handleOpenManualFromError}
                onNewPairing={handleNewPairing}
                onDismiss={controller.clearError}
              />

              {isPaired ? (
                <DropWell
                  session={controller.session}
                  onQueueFiles={controller.queueFiles}
                  onQueueFolder={controller.queueFolder}
                  onDropTransfer={controller.queueDropped}
                  onDisconnect={() => {
                    setManualExpanded(false);
                    void controller.disconnect();
                  }}
                  onNewPairing={handleNewPairing}
                />
              ) : (
                <PairingCard
                  session={controller.session}
                  pairLink={controller.pairLink}
                  manualExpanded={manualExpanded || controller.session.mode === "manual"}
                  qrScannerSupported={controller.qrScannerSupported}
                  onToggleManual={() => setManualExpanded(prev => !prev)}
                  onCopyPairLink={controller.copyPairLink}
                  onJoin={controller.join}
                  onStartQrScan={controller.startQrScan}
                  onParseAndJoinScanned={controller.parseAndJoinScanned}
                  onCancelConnecting={handleNewPairing}
                  onNewPairing={handleNewPairing}
                  onUseManual={controller.useManual}
                  onApplyManual={controller.applyManual}
                  onCopy={controller.copy}
                />
              )}

              {showQueue && (
                <TransferQueue
                  transfers={controller.transfers}
                  sessionStatus={controller.session.status}
                  onAccept={id => void controller.acceptFile(id)}
                  onCancel={id => void controller.cancelFile(id)}
                  onRetry={id => void controller.retryFile(id)}
                  onSave={id => void controller.saveFile(id)}
                  onClear={id => void controller.clearFile(id)}
                  onCopy={controller.copy}
                />
              )}
            </div>

            {/* Column 2: Secondary Stage (Clipboard + Telemetry) */}
            <div className="flex min-w-0 flex-col gap-4">
              <ClipboardBeamCard
                sessionStatus={controller.session.status}
                draft={controller.draft}
                history={controller.clipboardHistory}
                plaintextLimit={controller.plaintextLimit}
                onDraftChange={controller.setDraft}
                onBeamText={() => controller.beamText()}
                onPasteAndBeam={() => controller.pasteAndBeam()}
                onCopy={controller.copy}
              />

              <TelemetryBar
                telemetry={controller.telemetry}
                sessionStatus={controller.session.status}
              />
            </div>
          </div>
        </main>
      </div>

      <EngineDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        engineInfo={controller.engineInfo}
        wasmStatus={controller.telemetry.wasmStatus}
        triggerRef={engineTriggerRef}
      />

      <OnboardingTour
        open={tourOpen}
        isPaired={isPaired}
        onClose={() => setTourOpen(false)}
        triggerRef={tourTriggerRef}
        restoreFocusToTrigger={tourRestoreFocus}
      />

      <StarPromptToast
        hasCompletedAction={hasCompletedAction}
        suppressed={tourOpen || drawerOpen}
      />
    </div>
  );
}
