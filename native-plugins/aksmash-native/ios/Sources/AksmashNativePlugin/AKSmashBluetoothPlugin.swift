import Foundation
import CoreBluetooth
import Capacitor

/// Moves packets between the iPhone (peripheral) and the iPad (central). Their contents are encoded,
/// checked and decoded in src/core/bleCodec.ts, which also defines the UUIDs below.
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
        CAPPluginMethod(name: "broadcastStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendCommand", returnType: CAPPluginReturnPromise),
    ]

    private let serviceUUID = CBUUID(string: "A4530001-5A4B-4D53-4821-000000000001")
    private let shotCharUUID = CBUUID(string: "A4530002-5A4B-4D53-4821-000000000001")
    private let statusCharUUID = CBUUID(string: "A4530003-5A4B-4D53-4821-000000000001")
    private let commandCharUUID = CBUUID(string: "A4530004-5A4B-4D53-4821-000000000001")

    // Peripheral (iPhone Camera Sensor)
    private var peripheralManager: CBPeripheralManager?
    private var shotCharacteristic: CBMutableCharacteristic?
    private var statusCharacteristic: CBMutableCharacteristic?
    private var desiredLocalName = "AKSmash-Cam"
    private var shouldAdvertise = false
    private var shotSubscribers = Set<UUID>()
    private var lastStatus: Data?
    /// Packets waiting for room in the system's transmit queue, oldest first.
    private var outbox: [(data: Data, characteristic: CBMutableCharacteristic)] = []

    // Central (iPad Live Club Meter)
    private var centralManager: CBCentralManager?
    private var discoveredPeripherals: [String: CBPeripheral] = [:]
    /// The camera the user chose. Kept through dropouts so the link comes back on its own.
    private var wantedPeripheral: CBPeripheral?
    private var remoteCommandChar: CBCharacteristic?
    private var shouldScan = false

    private func notifyState(_ state: String, peerName: String? = nil, message: String? = nil) {
        var data: [String: Any] = ["state": state]
        if let peerName = peerName { data["peerName"] = peerName }
        if let message = message { data["message"] = message }
        notifyListeners("stateChange", data: data)
    }

    private func onMain(_ work: @escaping () -> Void) {
        DispatchQueue.main.async(execute: work)
    }

    // MARK: - Peripheral Actions

    @objc func startAdvertising(_ call: CAPPluginCall) {
        onMain {
            self.desiredLocalName = call.getString("localName") ?? "AKSmash-Cam"
            self.shouldAdvertise = true
            if self.peripheralManager == nil {
                self.peripheralManager = CBPeripheralManager(delegate: self, queue: .main)
            } else if self.peripheralManager?.state == .poweredOn {
                self.publishServiceAndAdvertise()
            } else {
                self.reportUnavailable(self.peripheralManager?.state)
            }
            call.resolve(["advertising": true])
        }
    }

    @objc func stopAdvertising(_ call: CAPPluginCall) {
        onMain {
            self.shouldAdvertise = false
            self.peripheralManager?.stopAdvertising()
            // A peripheral cannot hang up; withdrawing the service tells the iPad to let go.
            self.peripheralManager?.removeAllServices()
            self.clearPeripheralLink()
            self.notifyState("idle")
            call.resolve()
        }
    }

    @objc func broadcastShot(_ call: CAPPluginCall) {
        onMain { self.broadcast(call, on: self.shotCharacteristic) }
    }

    @objc func broadcastStatus(_ call: CAPPluginCall) {
        onMain {
            self.lastStatus = call.getString("packetHex").flatMap(Self.data(fromHex:))
            self.broadcast(call, on: self.statusCharacteristic)
        }
    }

    private func broadcast(_ call: CAPPluginCall, on characteristic: CBMutableCharacteristic?) {
        guard let data = call.getString("packetHex").flatMap(Self.data(fromHex:)) else {
            call.reject("Invalid packet")
            return
        }
        guard let characteristic = characteristic, !shotSubscribers.isEmpty else {
            call.resolve(["sent": false])
            return
        }
        outbox.append((data, characteristic))
        flushOutbox()
        call.resolve(["sent": true])
    }

    private func flushOutbox() {
        while let next = outbox.first {
            // False means the queue is full; peripheralManagerIsReady calls back when there is room.
            guard peripheralManager?.updateValue(next.data, for: next.characteristic, onSubscribedCentrals: nil) == true else { return }
            outbox.removeFirst()
        }
    }

    private func clearPeripheralLink() {
        shotSubscribers.removeAll()
        outbox.removeAll()
    }

    // MARK: - Central Actions

    @objc func startScanning(_ call: CAPPluginCall) {
        onMain {
            self.shouldScan = true
            if self.centralManager == nil {
                self.centralManager = CBCentralManager(delegate: self, queue: .main)
            } else if self.centralManager?.state == .poweredOn {
                self.scan()
            } else {
                self.reportUnavailable(self.centralManager?.state)
            }
            call.resolve(["scanning": true])
        }
    }

    @objc func stopScanning(_ call: CAPPluginCall) {
        onMain {
            self.shouldScan = false
            self.centralManager?.stopScan()
            call.resolve()
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        onMain {
            guard let id = call.getString("deviceId"), let peripheral = self.discoveredPeripherals[id] else {
                call.reject("AKSmash Camera device not found. Scan again.")
                return
            }
            self.shouldScan = false
            self.centralManager?.stopScan()
            self.wantedPeripheral = peripheral
            self.openConnection(to: peripheral)
            call.resolve()
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        onMain {
            self.letGo(message: nil)
            call.resolve()
        }
    }

    @objc func sendCommand(_ call: CAPPluginCall) {
        onMain {
            guard let data = call.getString("packetHex").flatMap(Self.data(fromHex:)) else {
                call.reject("Invalid packet")
                return
            }
            guard let p = self.wantedPeripheral, p.state == .connected, let char = self.remoteCommandChar else {
                call.resolve(["sent": false])
                return
            }
            p.writeValue(data, for: char, type: .withResponse)
            call.resolve(["sent": true])
        }
    }

    private func scan() {
        centralManager?.scanForPeripherals(withServices: [serviceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        notifyState("scanning")
    }

    private func openConnection(to peripheral: CBPeripheral, message: String? = nil) {
        remoteCommandChar = nil
        peripheral.delegate = self
        notifyState("connecting", peerName: peripheral.name, message: message)
        // Never times out: it completes whenever the camera is back in range.
        centralManager?.connect(peripheral, options: nil)
    }

    private func letGo(message: String?) {
        if let p = wantedPeripheral { centralManager?.cancelPeripheralConnection(p) }
        wantedPeripheral = nil
        remoteCommandChar = nil
        notifyState("disconnected", message: message)
    }

    private func reportUnavailable(_ state: CBManagerState?) {
        switch state {
        case .unauthorized:
            notifyState("error", message: "Bluetooth permission denied. Enable Bluetooth access for AKSmash in Settings.")
        case .poweredOff:
            notifyState("error", message: "Bluetooth is off. Turn it on to link the iPhone and iPad.")
        case .unsupported:
            notifyState("error", message: "This device does not support Bluetooth Low Energy.")
        default:
            break
        }
    }

    // MARK: - CBPeripheralManagerDelegate

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn {
            if shouldAdvertise { publishServiceAndAdvertise() }
        } else {
            clearPeripheralLink()
            reportUnavailable(peripheral.state)
        }
    }

    private func publishServiceAndAdvertise() {
        guard let pm = peripheralManager else { return }
        pm.stopAdvertising()
        pm.removeAllServices()
        clearPeripheralLink()

        let shotChar = CBMutableCharacteristic(type: shotCharUUID, properties: [.notify], value: nil, permissions: [.readable])
        let statusChar = CBMutableCharacteristic(type: statusCharUUID, properties: [.notify, .read], value: nil, permissions: [.readable])
        // Requiring encryption makes iOS ask to pair, so a stranger's device cannot stop or reset a session.
        let cmdChar = CBMutableCharacteristic(type: commandCharUUID, properties: [.write], value: nil, permissions: [.writeEncryptionRequired])
        shotCharacteristic = shotChar
        statusCharacteristic = statusChar

        let service = CBMutableService(type: serviceUUID, primary: true)
        service.characteristics = [shotChar, statusChar, cmdChar]
        pm.add(service)
        pm.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [serviceUUID],
            CBAdvertisementDataLocalNameKey: desiredLocalName,
        ])
        notifyState("advertising")
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        if let error = error { notifyState("error", message: "Bluetooth setup failed: \(error.localizedDescription)") }
    }

    public func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
        if let error = error { notifyState("error", message: "Cannot advertise: \(error.localizedDescription)") }
    }

    public func peripheralManagerIsReady(toUpdateSubscribers peripheral: CBPeripheralManager) {
        flushOutbox()
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didSubscribeTo characteristic: CBCharacteristic) {
        guard characteristic.uuid == shotCharUUID else { return }
        shotSubscribers.insert(central.identifier)
        notifyState("connected", peerName: "AKSmash-iPad")
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom characteristic: CBCharacteristic) {
        guard characteristic.uuid == shotCharUUID else { return }
        shotSubscribers.remove(central.identifier)
        guard shotSubscribers.isEmpty else { return }
        outbox.removeAll()
        notifyState(shouldAdvertise ? "advertising" : "idle")
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        guard request.characteristic.uuid == statusCharUUID, let status = lastStatus, request.offset <= status.count else {
            peripheral.respond(to: request, withResult: .attributeNotFound)
            return
        }
        request.value = status.subdata(in: request.offset..<status.count)
        peripheral.respond(to: request, withResult: .success)
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        guard let first = requests.first else { return }
        for req in requests where req.characteristic.uuid == commandCharUUID {
            if let data = req.value { notifyListeners("commandReceived", data: ["packetHex": Self.hex(data)]) }
        }
        // CoreBluetooth wants exactly one response per batch, addressed to the first request.
        peripheral.respond(to: first, withResult: .success)
    }

    // MARK: - CBCentralManagerDelegate

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard central.state == .poweredOn else {
            remoteCommandChar = nil
            reportUnavailable(central.state)
            return
        }
        if let wanted = wantedPeripheral {
            // Turning Bluetooth off invalidates peripherals, so look the camera up again.
            let peripheral = central.retrievePeripherals(withIdentifiers: [wanted.identifier]).first ?? wanted
            wantedPeripheral = peripheral
            openConnection(to: peripheral)
        } else if shouldScan {
            scan()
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
            "serviceUuid": serviceUUID.uuidString,
        ])
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices([serviceUUID])
    }

    public func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        guard peripheral.identifier == wantedPeripheral?.identifier else { return }
        notifyState("connecting", message: "Could not connect to the camera. Retrying.")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self = self, peripheral.identifier == self.wantedPeripheral?.identifier else { return }
            self.openConnection(to: peripheral)
        }
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard peripheral.identifier == wantedPeripheral?.identifier else { return }
        openConnection(to: peripheral, message: "Lost the camera. Reconnecting.")
    }

    // MARK: - CBPeripheralDelegate

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let service = peripheral.services?.first(where: { $0.uuid == serviceUUID }) else {
            letGo(message: "The iPhone is no longer sharing its camera. Start advertising there and scan again.")
            return
        }
        peripheral.discoverCharacteristics([shotCharUUID, statusCharUUID, commandCharUUID], for: service)
    }

    public func peripheral(_ peripheral: CBPeripheral, didModifyServices invalidatedServices: [CBService]) {
        guard invalidatedServices.contains(where: { $0.uuid == serviceUUID }) else { return }
        remoteCommandChar = nil
        peripheral.discoverServices([serviceUUID])
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        for char in service.characteristics ?? [] {
            if char.uuid == commandCharUUID {
                remoteCommandChar = char
            } else {
                peripheral.setNotifyValue(true, for: char)
            }
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        if let error = error {
            notifyState("error", message: "Cannot receive shots: \(error.localizedDescription)")
        } else if characteristic.uuid == shotCharUUID && characteristic.isNotifying {
            // Only now can shots arrive, so only now call it connected.
            notifyState("connected", peerName: peripheral.name ?? "AKSmash-Cam")
        } else if characteristic.uuid == statusCharUUID && characteristic.isNotifying {
            peripheral.readValue(for: characteristic)
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        if let error = error {
            notifyState("connected", peerName: peripheral.name, message: "The iPhone refused the command: \(error.localizedDescription). Accept the pairing request on both devices.")
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let data = characteristic.value else { return }
        let event = characteristic.uuid == shotCharUUID ? "shotReceived" : "statusReceived"
        notifyListeners(event, data: ["packetHex": Self.hex(data)])
    }

    // MARK: - Hex

    private static func hex(_ data: Data) -> String {
        return data.map { String(format: "%02X", $0) }.joined()
    }

    private static func data(fromHex hex: String) -> Data? {
        let digits = hex.compactMap { $0.hexDigitValue }
        guard digits.count % 2 == 0, !digits.isEmpty else { return nil }
        return Data(stride(from: 0, to: digits.count, by: 2).map { UInt8(digits[$0] << 4 | digits[$0 + 1]) })
    }
}
