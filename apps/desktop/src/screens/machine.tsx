import { IconTile } from "../tile";
import { desktop, useMachine } from "../api";
import { type Readings, UsageRows } from "../machine";
import { address } from "../machines";
import { link } from "../route";
import { Badge, Button, Icon, Title } from "../ui";
import { time } from "../words";

export function MachineScreen({ readings, open, busy }: {
  readings: Readings; open(): void; busy: boolean;
}) {
  const { destination } = useMachine();
  const { at, resources } = readings;
  const label = destination ? address(destination) : "This Mac";
  return (
    <div className="mx-auto max-w-[920px]">
      <Title
        about={`CPU, memory and disk of ${destination ? `${label}, over SSH` : "this Mac"}, ${desktop ? "read every ten seconds while this window is open." : "read when you open or return to this page. The Mac app reads them every ten seconds."}`}
        aside={
          <>
            <Button disabled={busy} onClick={() => { location.hash = link(["machines"]); }}>Manage machines</Button>
            <Button disabled={busy} onClick={open}>Switch machine…</Button>
          </>
        }
      >
        Machine
      </Title>
      <section className="card overflow-hidden" aria-label="Machine resources">
        <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
          <IconTile icon={destination ? "server" : "laptop"} size="lg" tone={destination ? "quiet" : "solid"} />
          <div className="min-w-0 flex-1 basis-44">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{resources?.hostname ?? label}</h2>
              <Badge tone="neutral">{destination ? "SSH" : "Local"}</Badge>
            </div>
            <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{destination ? "Connected over SSH" : "Local machine"}</p>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 text-[12px] leading-4 text-soft tabular-nums">
            <Icon name="clock" className="size-3.5" />
            {at ? `Read at ${time(at)}` : "Reading…"}
          </span>
        </div>
        <div className="px-4 py-4 sm:px-5">
          {at && !resources && (
            <p role="status" className="mb-3 flex items-start gap-2 rounded-[8px] bg-limited/10 px-2.5 py-2 text-[12px] leading-4 text-limited">
              <Icon name="warning" className="mt-px size-3.5 shrink-0" />
              The figures could not be read{destination ? " over SSH" : ""}, so they are unknown. {desktop ? "nikothine tries again in ten seconds." : "nikothine tries again when you return to this page."}
            </p>
          )}
          <UsageRows resources={resources} loading={!at} />
          <ul className="mt-3 space-y-0.5 text-[12px] leading-4 text-soft">
            <li><b className="font-medium text-ink">CPU</b> is the share of all cores in use, measured over a short moment.</li>
            <li><b className="font-medium text-ink">Memory</b> is what apps and the system use, out of the total.</li>
            <li><b className="font-medium text-ink">Disk</b> is the used space of the volume with your home folder.</li>
          </ul>
        </div>
      </section>
      <a
        href={link(["compare"])}
        className="-ml-2 mt-2 inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-[13px] font-medium text-accent transition-colors hover:bg-hover"
      >
        <Icon name="server" className="size-4" />Compare machines
      </a>
    </div>
  );
}
