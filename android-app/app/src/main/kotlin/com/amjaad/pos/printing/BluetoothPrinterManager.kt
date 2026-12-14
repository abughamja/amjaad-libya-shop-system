package com.amjaad.pos.printing

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.util.UUID
import kotlin.coroutines.resume

data class BtPrinterDevice(
    val name: String,
    val address: String,
    val type: Int,
)

class BluetoothPrinterManager(private val context: Context) {
    private val sppUuid = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

    private val adapter: BluetoothAdapter?
        get() = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    @SuppressLint("MissingPermission")
    fun listPairedPrinters(): List<BtPrinterDevice> {
        val bt = adapter ?: return emptyList()
        if (!bt.isEnabled) return emptyList()
        return runCatching {
            bt.bondedDevices.orEmpty().map { dev ->
                BtPrinterDevice(
                    name = dev.name?.ifBlank { dev.address } ?: dev.address,
                    address = dev.address,
                    type = dev.type,
                )
            }
        }.getOrDefault(emptyList())
    }

    fun buildEscPosRasterPayload(bitmap: Bitmap): ByteArray {
        val w = bitmap.width
        val h = bitmap.height
        val widthBytes = (w + 7) / 8
        val pixels = IntArray(w * h)
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h)

        val out = ByteArrayOutputStream()
        // ESC @ initialize
        out.write(byteArrayOf(0x1B, 0x40))
        // GS v 0 m xL xH yL yH (raster bit image)
        out.write(
            byteArrayOf(
                0x1D, 0x76, 0x30, 0x00,
                (widthBytes and 0xFF).toByte(),
                ((widthBytes shr 8) and 0xFF).toByte(),
                (h and 0xFF).toByte(),
                ((h shr 8) and 0xFF).toByte(),
            ),
        )

        val rowBuf = ByteArray(widthBytes)
        for (y in 0 until h) {
            rowBuf.fill(0)
            val rowOffset = y * w
            for (x in 0 until w) {
                val c = pixels[rowOffset + x]
                val lum = (Color.red(c) * 30 + Color.green(c) * 59 + Color.blue(c) * 11) / 100
                if (lum < 160) {
                    rowBuf[x shr 3] = (rowBuf[x shr 3].toInt() or (0x80 shr (x and 7))).toByte()
                }
            }
            out.write(rowBuf)
        }

        // Feed 4 lines & cut
        out.write(byteArrayOf(0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00))
        return out.toByteArray()
    }

    @SuppressLint("MissingPermission")
    suspend fun printBitmap(address: String, bitmap: Bitmap): Result<Unit> = withContext(Dispatchers.IO) {
        val bt = adapter ?: return@withContext Result.failure(IllegalStateException("البلوتوث غير مدعوم على هذا الجهاز"))
        if (!bt.isEnabled) return@withContext Result.failure(IllegalStateException("يرجى تشغيل البلوتوث أولاً"))

        val device = runCatching { bt.getRemoteDevice(address) }.getOrNull()
            ?: return@withContext Result.failure(IllegalStateException("تعذر العثور على الطابعة المحددة"))

        val payload = buildEscPosRasterPayload(bitmap)

        // Try Classic SPP RFCOMM first (most portable & desktop thermal Bluetooth printers)
        val sppRes = runCatching {
            bt.cancelDiscovery()
            val socket = device.createRfcommSocketToServiceRecord(sppUuid)
            socket.use { sock ->
                sock.connect()
                val stream = sock.outputStream
                var offset = 0
                val chunk = 1024
                while (offset < payload.size) {
                    val len = minOf(chunk, payload.size - offset)
                    stream.write(payload, offset, len)
                    stream.flush()
                    offset += len
                    Thread.sleep(8)
                }
                Thread.sleep(250)
            }
        }
        if (sppRes.isSuccess) return@withContext Result.success(Unit)

        // Fallback to BLE GATT write if Classic SPP isn't exposed (BLE-only thermal printers)
        if (device.type == BluetoothDevice.DEVICE_TYPE_LE || device.type == BluetoothDevice.DEVICE_TYPE_DUAL) {
            return@withContext writeOverBleGatt(device, payload)
        }

        Result.failure(sppRes.exceptionOrNull() ?: IllegalStateException("تعذر الاتصال بالطابعة عبر البلوتوث"))
    }

    @SuppressLint("MissingPermission")
    private suspend fun writeOverBleGatt(device: BluetoothDevice, payload: ByteArray): Result<Unit> =
        suspendCancellableCoroutine { cont ->
            var done = false
            fun finish(r: Result<Unit>) {
                if (!done && cont.isActive) {
                    done = true
                    cont.resume(r)
                }
            }

            device.connectGatt(
                context,
                false,
                object : BluetoothGattCallback() {
                    private var writeChar: BluetoothGattCharacteristic? = null
                    private var offset = 0

                    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                        if (newState == BluetoothProfile.STATE_CONNECTED) {
                            gatt.discoverServices()
                        } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                            gatt.close()
                            if (!done) finish(Result.failure(IllegalStateException("انقطع اتصال BLE بالطابعة")))
                        }
                    }

                    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                        val target = gatt.services
                            .flatMap { it.characteristics }
                            .firstOrNull { ch ->
                                (ch.properties and BluetoothGattCharacteristic.PROPERTY_WRITE) != 0 ||
                                    (ch.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                            }
                        if (target == null) {
                            gatt.close()
                            finish(Result.failure(IllegalStateException("لم يتم العثور على قناة طباعة BLE")))
                            return
                        }
                        writeChar = target
                        sendNextChunk(gatt)
                    }

                    private fun sendNextChunk(gatt: BluetoothGatt) {
                        val ch = writeChar ?: return
                        if (offset >= payload.size) {
                            gatt.disconnect()
                            finish(Result.success(Unit))
                            return
                        }
                        val len = minOf(20, payload.size - offset)
                        val slice = payload.copyOfRange(offset, offset + len)
                        offset += len
                        @Suppress("DEPRECATION")
                        ch.value = slice
                        @Suppress("DEPRECATION")
                        val ok = gatt.writeCharacteristic(ch)
                        if (!ok) {
                            gatt.close()
                            finish(Result.failure(IllegalStateException("فشل إرسال البيانات عبر BLE")))
                        }
                    }

                    override fun onCharacteristicWrite(
                        gatt: BluetoothGatt,
                        characteristic: BluetoothGattCharacteristic,
                        status: Int,
                    ) {
                        sendNextChunk(gatt)
                    }
                },
            )
        }
}
