/// <reference types="web-bluetooth" />
import { renderBarcodeLabelMono, buildBarcodeRawPayload } from "./barcode-svg";

export class BluetoothPrinter {
  private device: BluetoothDevice | null = null;
  private server: BluetoothRemoteGATTServer | null = null;
  private writeCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;

  // Common UUIDs for generic thermal BLE printers
  private static readonly SERVICE_UUIDS = [
    "00001101-0000-1000-8000-00805f9b34fb", // Standard Serial Port Profile (SPP) / PT-260
    "000018f0-0000-1000-8000-00805f9b34fb", // Generic SPP
    "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // XPrinter / Generic
    "49535343-fe7d-4ae5-8fa9-9fafd205e455", // Issc
    "0000fee7-0000-1000-8000-00805f9b34fb", // WeChat BLE
    "0000ff00-0000-1000-8000-00805f9b34fb", // Common thermal printer BLE
  ];

  async connect(): Promise<boolean> {
    try {
      if (!navigator.bluetooth) {
        throw new Error(
          "Web Bluetooth is not supported in this browser. Please use Google Chrome or Microsoft Edge.",
        );
      }

      this.device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: BluetoothPrinter.SERVICE_UUIDS,
      });

      this.device.addEventListener(
        "gattserverdisconnected",
        this.handleDisconnect,
      );

      if (!this.device.gatt) throw new Error("No GATT server found on device");

      this.server = await this.device.gatt.connect();

      const services = await this.server.getPrimaryServices();
      let foundService: BluetoothRemoteGATTService | null = null;

      // Try to find a known service
      for (const service of services) {
        if (BluetoothPrinter.SERVICE_UUIDS.includes(service.uuid)) {
          foundService = service;
          break;
        }
      }

      // Fallback: use any service that has a write characteristic
      if (!foundService) {
        for (const service of services) {
          const characteristics = await service.getCharacteristics();
          const writeChar = characteristics.find(
            (c: any) => c.properties.write || c.properties.writeWithoutResponse,
          );
          if (writeChar) {
            foundService = service;
            break;
          }
        }
      }

      if (!foundService) {
        throw new Error("Could not find a compatible printer service.");
      }

      const characteristics = await foundService.getCharacteristics();
      this.writeCharacteristic =
        characteristics.find(
          (c: any) => c.properties.write || c.properties.writeWithoutResponse,
        ) || null;

      if (!this.writeCharacteristic) {
        throw new Error(
          "Could not find a writable characteristic on the printer.",
        );
      }

      return true;
    } catch (error) {
      console.error("Bluetooth connection failed:", error);
      this.disconnect();
      throw error;
    }
  }

  private handleDisconnect = () => {
    console.log("Bluetooth printer disconnected");
    this.device = null;
    this.server = null;
    this.writeCharacteristic = null;
  };

  disconnect() {
    if (this.device && this.device.gatt?.connected) {
      this.device.gatt.disconnect();
    }
    this.handleDisconnect();
  }

  isConnected(): boolean {
    return !!this.writeCharacteristic;
  }

  /**
   * Send raw printer byte payload directly over BLE GATT characteristic with chunking.
   */
  async printRawBytes(payload: Uint8Array): Promise<void> {
    if (!this.writeCharacteristic) throw new Error("Printer not connected");
    await this.writeChunked(payload);
  }

  /**
   * High-precision 203-DPI TSPL label print via BLE.
   */
  async printTSPL(
    productName: string,
    barcode: string,
    storeName?: string,
    priceText?: string,
  ) {
    if (!this.writeCharacteristic) throw new Error("Printer not connected");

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
      protocol: "tspl",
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

    await this.printRawBytes(payload);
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
    if (!this.writeCharacteristic) throw new Error("Printer not connected");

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

    await this.printRawBytes(payload);
  }

  private async writeChunked(data: Uint8Array) {
    if (!this.writeCharacteristic) return;
    const chunkSize = 100; // Safe chunk size for BLE (usually 20-512)
    for (let i = 0; i < data.length; i += chunkSize) {
      const chunk = data.slice(i, i + chunkSize);
      await this.writeCharacteristic.writeValue(chunk);
      // A printer that confirms every chunk sets the pace itself; one that does not gets time to take it in
      if (!this.writeCharacteristic.properties.write) await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

export const bluetoothPrinter = new BluetoothPrinter();
