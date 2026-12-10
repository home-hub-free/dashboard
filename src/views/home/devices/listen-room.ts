/** The listen-mode block of a satellite's sheet: whether the house hears this room, and its quiet hours. */
import { getOverlayData, updateOverlayData } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { getListenRoom, ListenRoom, setListenRoom } from "../../../utils/server-handler";

const pad2 = (hour: number) => (hour < 10 ? "0" + hour : "" + hour) + ":00";
/** Hour options for a quiet-hours <select>, current value first (the same trick as
 * noiseTimerOptions: bindrjs can't drive :selected, the browser picks the first). */
function hourOptions(current: number): { v: string; label: string }[] {
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  return [current, ...hours.filter((hour) => hour !== current)].map((hour) => ({ v: hour + "", label: pad2(hour) }));
}

const LISTEN_WHY: Record<string, string> = {
  house_off: "La casa no está escuchando ningún cuarto.",
  dev_mode: "En pausa mientras el modo desarrollo está encendido: «Catalina…» sí funciona.",
  room_off: "La casa no está escuchando este cuarto.",
  paused: "En pausa por un rato: alguien lo pidió por voz.",
  quiet_hours: "Cerrado por ahora: son horas de silencio.",
  sleep_sounds: "En silencio por ahora: están sonando los sonidos para dormir.",
};

/** The listen-mode block of the satellite sheet, as plain data the template reads:
 * the on/off state, a one-line note on what is happening now, and the two hour selects. */
function listenView(room: ListenRoom) {
  const [from, to] = room.quiet;
  return {
    listen: {
      on: room.on,
      own: room.own_quiet,
      note: room.why ? LISTEN_WHY[room.why] : "Escuchando. Solo habla cuando ayuda.",
      quietNote: room.own_quiet
        ? `De ${pad2(from)} a ${pad2(to)} no habla por su cuenta y el micrófono se cierra en este cuarto.`
        : `Igual que la casa: de ${pad2(from)} a ${pad2(to)}.`,
    },
    listenFrom: hourOptions(from),
    listenTo: hourOptions(to),
    listenQuiet: [from, to],
  };
}

/** Listen mode (docs/plans/LISTEN_MODE.md): the satellite sheet shows whether the house
 * hears this room and its quiet hours. Fetched after the sheet opens (the listen service
 * is a separate process; when it is down the block simply never appears) and painted
 * onto the CURRENT overlay blob, never the stale snapshot from before the await. */
export function loadListen(device: any) {
  if (device?.deviceCategory !== "voice-satellite" || !device.zone) return;
  getListenRoom(device.zone).then((room) => paintListen(device.id, room));
}

function paintListen(deviceId: string, room: ListenRoom | null) {
  const live = getOverlayData();
  if (!room || !live || live.id !== deviceId) return;
  updateOverlayData({ ...live, ...listenView(room) });
}

function writeListen(device: any, body: { on?: boolean; quiet?: [number, number] | null }) {
  return setListenRoom({ zone: device.zone, ...body }).then((room) => {
    if (!room) showToaster({ message: "No se pudo cambiar la escucha de este cuarto", from: "bottom", timer: 2500 });
    else paintListen(device.id, room);
  });
}

export function setListen(device: any, on: boolean) {
  return writeListen(device, { on });
}

/** One of the two hour selects changed; the other keeps its current value. */
export function setListenQuiet(device: any, which: "from" | "to", value: string) {
  const cur = [...(device.listenQuiet ?? [21, 8])];
  const next: [number, number] = which === "from" ? [Number(value), Number(cur[1])] : [Number(cur[0]), Number(value)];
  return writeListen(device, { quiet: next });
}

export function clearListenQuiet(device: any) {
  return writeListen(device, { quiet: null });
}
