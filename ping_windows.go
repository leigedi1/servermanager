package main

import (
	"encoding/binary"
	"golang.org/x/sys/windows"
	"net"
	"unsafe"
)

var ipHelper = windows.NewLazySystemDLL("iphlpapi.dll")
var createICMP = ipHelper.NewProc("IcmpCreateFile")
var closeICMP = ipHelper.NewProc("IcmpCloseHandle")
var sendICMP = ipHelper.NewProc("IcmpSendEcho")

// Use the Windows IP Helper API without raw-socket privileges.
func pingIPv4(ip net.IP) int {
	if ip.To4() == nil {
		return 0
	}
	h, _, _ := createICMP.Call()
	if h == uintptr(windows.InvalidHandle) {
		return 0
	}
	defer closeICMP.Call(h)
	var reply [128]byte
	msg := random(8)
	n, _, _ := sendICMP.Call(h, uintptr(binary.LittleEndian.Uint32(ip.To4())), uintptr(unsafe.Pointer(&msg[0])), uintptr(len(msg)), 0, uintptr(unsafe.Pointer(&reply[0])), uintptr(len(reply)), 800)
	if n == 0 || binary.LittleEndian.Uint32(reply[4:]) != 0 {
		return 0
	}
	return max(1, int(binary.LittleEndian.Uint32(reply[8:])))
}
