tolk 1.4

const OP_STORE_DATA = 0x53544f52;
const OP_LINK_BAG_ID = 0x42414749;
const OP_WITHDRAW = 0x57445257;
// Kept on the vault so storage fees never freeze the contract.
const MIN_RESERVE_NANO = 50000000;

struct VaultStorage {
    ownerAddress: address;
    energyReserveNano: coins;
    tonStorageBagId: uint256;
    payloadCell: cell;
}

fun VaultStorage.load(): VaultStorage {
    return VaultStorage.fromCell(contract.getData());
}

fun VaultStorage.save(self) {
    contract.setData(self.toCell());
}

fun onInternalMessage(myBalance: int, msgValue: int, inMsgFull: cell, inMsgBody: slice) {
    if (inMsgBody.isEmpty()) {
        return;
    }
    var msgCs = inMsgFull.beginParse();
    val flags = msgCs.loadUint(4);
    if ((flags & 1) != 0) {
        return;
    }
    val sender = msgCs.loadAddress();
    val op = inMsgBody.loadUint(32);
    var storage = VaultStorage.load();
    assert(sender == storage.ownerAddress) throw 401;

    if (op == OP_STORE_DATA) {
        storage.payloadCell = inMsgBody.loadRef();
        storage.save();
    } else if (op == OP_LINK_BAG_ID) {
        storage.tonStorageBagId = inMsgBody.loadUint(256);
        storage.save();
    } else if (op == OP_WITHDRAW) {
        val amount = inMsgBody.loadCoins();
        assert(amount > 0 && myBalance - msgValue - amount >= MIN_RESERVE_NANO) throw 402;
        val withdrawMsg = createMessage({
            bounce: false,
            dest: storage.ownerAddress,
            value: amount,
        });
        withdrawMsg.send(SEND_MODE_PAY_FEES_SEPARATELY | SEND_MODE_BOUNCE_ON_ACTION_FAIL);
    } else {
        throw 0xFFFF;
    }
}

get fun getTonStorageBagId(): uint256 {
    val storage = VaultStorage.load();
    return storage.tonStorageBagId;
}
