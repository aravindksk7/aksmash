import Foundation
import CoreBluetooth
import Capacitor

@objc(AKSmashBluetoothPlugin)
public class AKSmashBluetoothPlugin: CAPPlugin, CAPBridgedPlugin, CBPeripheralManagerDelegate, CBCentralManagerDelegate, CBPeripheralDelegate {
    public let identifier = "AKSmashBluetoothPlugin"
    public let jsName = "AKSmashBluetooth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startAdvertising", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAdvertising", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startScanning", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScanning", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "broadcastShot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendCommand", returnType: CAPPluginReturnPromise),
    ]

    private let serviceUUID = CBUUID(string: AKSmashBleCodec.serviceUUID)
    private let shotCharUUID = CBUUID(string: AKSmashBleCodec.shotCharUUID)
    private let statusCharUUID = CBUUID(string: AKSmashBleCodec.statusCharUUID)
    private let commandCharUUID = CBUUID(string: AKSmashBleCodec.commandCharUUID)

    // Peripheral (iPhone Camera Sensor)
    private var peripheralManager: CBPeripheralManager?
    private var shotCharacteristic: CBMutableCharacteristic?
    private var statusCharacteristic: CBMutableCharacteristic?
    private var commandCharacteristic: CBMutableCharacteristic?
    private var desiredLocalName: String = "AKSmash-Cam"
    private var shouldAdvertise: Bool = false

    // Central (iPad Live Club Meter)
    private var centralManager: CBCentralManager?
    private var discoveredPeripherals: [String: CBPeripheral] = [:]
    private var connectedPeripheral: CBPeripheral?
    private var remoteCommandChar: CBCharacteristic?
    private var shouldScan: Bool = false

    // MARK: - Peripheral Actions

    @objc func startAdvertising(_ call: CAPPluginCall) {
        desiredLocalName = call.getString("localName") ?? "AKSmash-Cam"
        shouldAdvertise = true
        if peripheralManager == nil {
            peripheralManager = CBPeripheralManager(delegate: self, queue: .main)
        } else if peripheralManager?.state == .poweredOn {
            publishServiceAndAdvertise()
        }
        call.resolve(["advertising": true])
    }

    @objc func stopAdvertising(_ call: CAPPluginCall) {
        shouldAdvertise = false
        peripheralManager?.stopAdvertising()
        notifyListeners("stateChange", data: ["state": "idle"])
        call.resolve()
    }

    @objc func broadcastShot(_ call: CAPPluginCall) {
        guard let hex = call.getString("packetHex"),
              let data = AKSmashBleCodec.dataFromHex(hex),
              let char = shotCharacteristic,
              let pm = peripheralManager else {
            call.resolve(["sent": false])
            return
        }
        let ok = pm.updateValue(data, for: char, onSubscribedCentrals: nil)
        call.resolve(["sent": ok])
    }

    // MARK: - Central Actions

    @objc func startScanning(_ call: CAPPluginCall) {
        shouldScan = true
        if centralManager == nil {
            centralManager = CBCentralManager(delegate: self, queue: .main)
        } else if centralManager?.state == .poweredOn {
            centralManager?.scanForPeripherals(withServices: [serviceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
            notifyListeners("stateChange", data: ["state": "scanning"])
        }
        call.resolve(["scanning": true])
    }

    @objc func stopScanning(_ call: CAPPluginCall) {
        shouldScan = false
        centralManager?.stopScan()
        call.resolve()
    }

    @objc func connect(_ call: CAPPluginCall) {
        guard let id = call.getString("deviceId"), let peripheral = discoveredPeripherals[id] else {
            call.reject("AKSmash Camera device not found")
            return
        }
        centralManager?.stopScan()
        connectedPeripheral = peripheral
        peripheral.delegate = self
        notifyListeners("stateChange", data: ["state": "connecting"])
        centralManager?.connect(peripheral, options: nil)
        call.resolve(["connected": true])
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        if let p = connectedPeripheral {
            centralManager?.cancelPeripheralConnection(p)
        }
        connectedPeripheral = nil
        remoteCommandChar = nil
        notifyListeners("stateChange", data: ["state": "disconnected"])
        call.resolve()
    }

    @objc func sendCommand(_ call: CAPPluginCall) {
        guard let hex = call.getString("commandHex"),
              let data = AKSmashBleCodec.dataFromHex(hex),
              let p = connectedPeripheral,
              let char = remoteCommandChar else {
            call.resolve(["sent": false])
            return
        }
        p.writeValue(data, for: char, type: .withResponse)
        call.resolve(["sent": true])
    }

    // MARK: - CBPeripheralManagerDelegate

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn && shouldAdvertise {
            publishServiceAndAdvertise()
        } else if peripheral.state == .unauthorized || peripheral.state == .poweredOff {
            notifyListeners("stateChange", data: ["state": "error"])
        }
    }

    private func publishServiceAndAdvertise() {
        guard let pm = peripheralManager else { return }
        pm.removeAllServices()

        let shotChar = CBMutableCharacteristic(
            type: shotCharUUID,
            properties: [.notify],
            value: nil,
            permissions: [.readable]
        )
        let statusChar = CBMutableCharacteristic(
            type: statusCharUUID,
            properties: [.notify, .read],
            value: nil,
            permissions: [.readable]
        )
        let cmdChar = CBMutableCharacteristic(
            type: commandCharUUID,
            properties: [.write, .writeWithoutResponse],
            value: nil,
            permissions: [.writeable]
        )

        shotCharacteristic = shotChar
        statusCharacteristic = statusChar
        commandCharacteristic = cmdChar

        let service = CBMutableService(type: serviceUUID, primary: true)
        service.characteristics = [shotChar, statusChar, cmdChar]
        pm.add(service)

        pm.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [serviceUUID],
            CBAdvertisementDataLocalNameKey: desiredLocalName,
        ])
        notifyListeners("stateChange", data: ["state": "advertising"])
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didSubscribeTo characteristic: CBCharacteristic) {
        notifyListeners("stateChange", data: ["state": "connected", "peerName": "AKSmash-iPad"])
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom characteristic: CBCharacteristic) {
        notifyListeners("stateChange", data: ["state": shouldAdvertise ? "advertising" : "disconnected"])
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for req in requests {
            if req.characteristic.uuid == commandCharUUID, let data = req.value, let cmd = AKSmashBleCodec.decodeCommand(data) {
                notifyListeners("commandReceived", data: ["command": cmd.label])
            }
            peripheral.respond(to: req, withResult: .success)
        }
    }

    // MARK: - CBCentralManagerDelegate

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn && shouldScan {
            central.scanForPeripherals(withServices: [serviceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
            notifyListeners("stateChange", data: ["state": "scanning"])
        } else if central.state == .unauthorized || central.state == .poweredOff {
            notifyListeners("stateChange", data: ["state": "error"])
        }
    }

    public func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        discoveredPeripherals[id] = peripheral
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? "AKSmash-Cam"
        notifyListeners("deviceFound", data: [
            "id": id,
            "name": name,
            "rssi": RSSI.intValue,
            "serviceUuid": AKSmashBleCodec.serviceUUID,
        ])
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices([serviceUUID])
        notifyListeners("stateChange", data: ["state": "connected", "peerName": peripheral.name ?? "AKSmash-Cam"])
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        remoteCommandChar = nil
        notifyListeners("stateChange", data: ["state": "disconnected"])
    }

    // MARK: - CBPeripheralDelegate

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let services = peripheral.services else { return }
        for service in services where service.uuid == serviceUUID {
            peripheral.discoverCharacteristics([shotCharUUID, statusCharUUID, commandCharUUID], for: service)
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard let chars = service.characteristics else { return }
        for char in chars {
            if char.uuid == shotCharUUID || char.uuid == statusCharUUID {
                peripheral.setNotifyValue(true, for: char)
            } else if char.uuid == commandCharUUID {
                remoteCommandChar = char
            }
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic.uuid == shotCharUUID, let data = characteristic.value else { return }
        if let shot = AKSmashBleCodec.decodeShot(data) {
            notifyListeners("shotReceived", data: shot.toDictionary())
        }
    }
}
