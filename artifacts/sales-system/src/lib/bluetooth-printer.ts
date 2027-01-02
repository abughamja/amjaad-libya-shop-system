/// <reference types="web-bluetooth" />
import { renderBarcodeLabelMono, buildBarcodeRawPayload } from "./barcode-svg";

/** What a failed connection means, by the name of the browser's error. */
const PROBLEMS: Record<string, string> = {
  NotFoundError: "لم يتم العثور على الطابعة عبر البلوتوث. تأكد أنها مشغّلة وقريبة وغير متصلة بهاتف، ثم أعد المحاولة.",
  NetworkError: "الطابعة لا تستجيب عبر البلوتوث. أطفئها وشغّلها، وتأكد أنها غير متصلة بهاتف، ثم أعد المحاولة.",
  SecurityError: "اضغط زر الطباعة مرة أخرى.",
};
/** Sent on `window` while a printer is being looked for; the picker shows what is nearby. */
export const SEARCH_EVENT = "bluetooth-search";
/** Without labels for this long the printer is let go, so that a phone can use it. */
const IDLE_MS = 60000;
const TRIES = 3;

export class BluetoothPrinter {
  /** Kept after a disconnect: the same printer is connected again without a new search. */
  private device: BluetoothDevice | null = null;
  private writeCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private connecting: Promise<void> | null = null;
  private idle: ReturnType<typeof setTimeout> | undefined;

  // Common UUIDs for generic thermal BLE printers
  private static readonly SERVICE_UUIDS = [
    "00001101-0000-1000-8000-00805f9b34fb", // Standard Serial Port Profile (SPP) / PT-260
    "000018f0-0000-1000-8000-00805f9b34fb", // Generic SPP
    "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // XPrinter / Generic
    "49535343-fe7d-4ae5-8fa9-9fafd205e455", // Issc
    "0000fee7-0000-1000-8000-00805f9b34fb", // WeChat BLE
    "0000ff00-0000-1000-8000-00805f9b34fb", // Common thermal printer BLE
  ];

  get name(): string {
    return this.device?.name || "طابعة بلوتوث";
  }

  /** One attempt at a time: a label waits for the connection that was started when its window opened. */
  private connect(): Promise<void> {
    if (this.writeCharacteristic) return Promise.resolve();
    this.connecting ??= this.findAndOpen().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async findAndOpen(): Promise<void> {
    try {
      this.device ??= await this.search();
      for (let left = TRIES; ; left--) {
        try {
          this.writeCharacteristic = await this.open(this.device);
          return;
        } catch (error) {
          // The first attempt often fails although the printer is there
          this.device.gatt?.disconnect();
          if (left <= 1) throw error;
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
      }
    } catch (error: any) {
      console.warn("Bluetooth connection failed:", error);
      this.device = null;
      throw new Error(PROBLEMS[error?.name] ?? error?.message);
    }
  }

  private async search(): Promise<BluetoothDevice> {
    if (!navigator.bluetooth) throw new Error("البلوتوث غير متاح على هذا الكمبيوتر.");
    window.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: true }));
    try {
      const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BluetoothPrinter.SERVICE_UUIDS });
      device.addEventListener("gattserverdisconnected", () => {
        if (this.device === device) this.writeCharacteristic = null;
      });
      return device;
    } finally {
      window.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: false }));
    }
  }

  private async open(device: BluetoothDevice): Promise<BluetoothRemoteGATTCharacteristic> {
    if (!device.gatt) throw new Error("هذا الجهاز ليس طابعة.");
    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    // A service known from printers first, then any other that takes data
    const known = (s: BluetoothRemoteGATTService) => Number(BluetoothPrinter.SERVICE_UUIDS.includes(s.uuid));
    for (const service of [...services].sort((a, b) => known(b) - known(a))) {
      const writable = (await service.getCharacteristics()).find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (writable) return writable;
    }
    throw new Error("هذا الجهاز ليس طابعة.");
  }

  /** Connects ahead of a label, when the printer is known from an earlier one. */
  prepare(): void {
    if (this.device) this.connect().then(() => this.rest(), () => {});
  }

  /** Connects if needed and sends a finished job. */
  async print(payload: Uint8Array): Promise<void> {
    clearTimeout(this.idle);
    await this.connect();
    const chunkSize = 100; // Safe chunk size for BLE (usually 20-512)
    try {
      for (let i = 0; i < payload.length; i += chunkSize) {
        const to = this.writeCharacteristic;
        if (!to) throw Object.assign(new Error(), { name: "NetworkError" });
        await to.writeValue(payload.slice(i, i + chunkSize));
        // A printer that confirms every chunk sets the pace itself; one that does not gets time to take it in
        if (!to.properties.write) await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } catch (error: any) {
      this.writeCharacteristic = null;
      this.device?.gatt?.disconnect();
      throw new Error(PROBLEMS[error?.name] ?? PROBLEMS.NetworkError);
    }
    this.rest();
  }

  private rest() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.device?.gatt?.disconnect(), IDLE_MS);
  }

  /**
   * High-precision 203-DPI CPCL label print via BLE.
   */
  async printCPCL(
    productName: string,
    barcode: string,
    storeName?: string,
    priceText?: string,
  ) {
    const mono = renderBarcodeLabelMono({
      widthMm: 40,
      heightMm: 30,
      productName,
      barcode,
      storeName,
      priceText,
      symbology: "auto",
      moduleWidth: 2,
      bwr: 1,
    });

    const payload = buildBarcodeRawPayload({
      protocol: "cpcl",
      labelWidthMm: 40,
      labelHeightMm: 30,
      thermalHeat: "normal",
      printMode: "graphics",
      paperAlignment: "center",
      monoBytes: mono.monoBytes,
      wDots: mono.wDots,
      hDots: mono.hDots,
      cleanBarcode: barcode,
      productName,
      priceText,
      storeName,
      moduleWidth: 2,
    });

    await this.print(payload);
  }
}

export const bluetoothPrinter = new BluetoothPrinter();
