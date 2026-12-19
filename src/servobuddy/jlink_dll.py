"""J-Link shared-library calls used by sampling, memory writes, and SWO."""

from __future__ import annotations

import ctypes
import ctypes.util
import os
import sys


HSS_FLAG_TIMESTAMP_US = 1
TIF_SWD = 1
SWO_IF_UART = 0
SWO_CMD_STOP = 1
SWO_CMD_FLUSH = 2
FLASH_BANKS = 16


class HssBlock(ctypes.Structure):
    _fields_ = [
        ("Addr", ctypes.c_uint32),
        ("NumBytes", ctypes.c_uint32),
        ("Flags", ctypes.c_uint32),
        ("Dummy", ctypes.c_uint32),
    ]


class EmuConnectInfo(ctypes.Structure):
    _fields_ = [
        ("SerialNumber", ctypes.c_uint32),
        ("Connection", ctypes.c_uint),
        ("USBAddr", ctypes.c_uint32),
        ("aIPAddr", ctypes.c_uint8 * 16),
        ("Time", ctypes.c_int),
        ("Time_us", ctypes.c_uint64),
        ("HWVersion", ctypes.c_uint32),
        ("abMACAddr", ctypes.c_uint8 * 6),
        ("acProduct", ctypes.c_char * 32),
        ("acNickName", ctypes.c_char * 32),
        ("acFWString", ctypes.c_char * 112),
        ("IsDHCPAssignedIP", ctypes.c_char),
        ("IsDHCPAssignedIPIsValid", ctypes.c_char),
        ("NumIPConnections", ctypes.c_char),
        ("NumIPConnectionsIsValid", ctypes.c_char),
        ("aPadding", ctypes.c_uint8 * 34),
    ]


class FlashArea(ctypes.Structure):
    _fields_ = [("Addr", ctypes.c_uint32), ("Size", ctypes.c_uint32)]


class FlashBankInfo(ctypes.Structure):
    _fields_ = [
        ("sBankName", ctypes.c_void_p),
        ("sAlgoFile", ctypes.c_void_p),
        ("AlgoType", ctypes.c_uint32),
        ("BaseAddr", ctypes.c_uint32),
        ("paBlockInfo", ctypes.c_void_p),
        ("pAlgoInfo", ctypes.c_void_p),
    ]


class PCodeInfo(ctypes.Structure):
    _fields_ = [("pPCode", ctypes.c_void_p), ("NumBytes", ctypes.c_uint32)]


class FlashBankInfoExt(ctypes.Structure):
    _fields_ = [
        ("pRAMCodeTurbo_LE", ctypes.c_void_p),
        ("pRAMCodeTurbo_BE", ctypes.c_void_p),
        ("pRAMCode_LE", ctypes.c_void_p),
        ("pRAMCode_BE", ctypes.c_void_p),
        ("SizeRAMCodeTurbo_LE", ctypes.c_uint32),
        ("SizeRAMCodeTurbo_BE", ctypes.c_uint32),
        ("SizeRAMCode_LE", ctypes.c_uint32),
        ("SizeRAMCode_BE", ctypes.c_uint32),
        ("pPCode", ctypes.c_void_p),
        ("SizePCode", ctypes.c_uint32),
    ]


class DeviceInfo(ctypes.Structure):
    _fields_ = [
        ("SizeOfStruct", ctypes.c_uint32),
        ("sName", ctypes.c_void_p),
        ("CoreId", ctypes.c_uint32),
        ("FlashAddr", ctypes.c_uint32),
        ("RAMAddr", ctypes.c_uint32),
        ("EndianMode", ctypes.c_char),
        ("FlashSize", ctypes.c_uint32),
        ("RAMSize", ctypes.c_uint32),
        ("sManu", ctypes.c_void_p),
        ("aFlashArea", FlashArea * 32),
        ("aRAMArea", FlashArea * 32),
        ("Core", ctypes.c_uint32),
        ("aFlashBank", FlashBankInfo * FLASH_BANKS),
        ("aPCodes", PCodeInfo * 10),
        ("aFlashBankExt", FlashBankInfoExt * FLASH_BANKS),
        ("sNote", ctypes.c_void_p),
        ("sDeviceFamily", ctypes.c_void_p),
        ("Flags", ctypes.c_uint32),
        ("sJLinkScriptFile", ctypes.c_void_p),
    ]


def library_path():
    if sys.platform.startswith("win"):
        names = ("JLink_x64", "JLinkARM", "jlinkarm")
    elif sys.platform == "darwin":
        names = ("jlinkarm", "libjlinkarm")
    else:
        names = ("jlinkarm", "libjlinkarm")
    for name in names:
        found = ctypes.util.find_library(name)
        if found:
            return found
    extras = []
    if sys.platform.startswith("win"):
        extras = [
            os.path.expandvars(r"%ProgramFiles%\SEGGER\JLink\JLink_x64.dll"),
            os.path.expandvars(r"%ProgramFiles%\SEGGER\JLink\JLinkARM.dll"),
        ]
    elif sys.platform == "darwin":
        extras = ["/Applications/SEGGER/JLink/libjlinkarm.dylib"]
    else:
        extras = ["/usr/lib/libjlinkarm.so", "/opt/SEGGER/JLink/libjlinkarm.so"]
    for path in extras:
        if path and os.path.isfile(path):
            return path
    return None


def load_library():
    path = library_path()
    if not path:
        return None
    loader = ctypes.WinDLL if sys.platform.startswith("win") else ctypes.CDLL
    library = loader(path)
    library.JLINKARM_Open.restype = ctypes.c_char_p
    library.JLINKARM_Close.restype = None
    library.JLINKARM_ReadMemEx.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32]
    library.JLINKARM_ReadMemEx.restype = ctypes.c_int32
    library.JLINKARM_WriteMemEx.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32]
    library.JLINKARM_WriteMemEx.restype = ctypes.c_int32
    library.JLINKARM_EMU_SelectByUSBSN.argtypes = [ctypes.c_uint32]
    library.JLINKARM_EMU_SelectByUSBSN.restype = ctypes.c_int32
    library.JLINKARM_SetSpeed.argtypes = [ctypes.c_uint32]
    library.JLINKARM_TIF_Select.argtypes = [ctypes.c_int]
    library.JLINKARM_TIF_Select.restype = ctypes.c_int32
    library.JLINKARM_ExecCommand.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int32]
    library.JLINKARM_ExecCommand.restype = ctypes.c_int32
    library.JLINKARM_Connect.restype = ctypes.c_int32
    library.JLINKARM_EMU_GetList.argtypes = [ctypes.c_int32, ctypes.c_void_p, ctypes.c_int32]
    library.JLINKARM_EMU_GetList.restype = ctypes.c_int32
    library.JLINKARM_DEVICE_GetInfo.argtypes = [ctypes.c_int32, ctypes.POINTER(DeviceInfo)]
    library.JLINKARM_DEVICE_GetInfo.restype = ctypes.c_int32
    library.JLINK_HSS_Start.argtypes = [ctypes.POINTER(HssBlock), ctypes.c_int32, ctypes.c_int32, ctypes.c_int32]
    library.JLINK_HSS_Start.restype = ctypes.c_int32
    library.JLINK_HSS_Read.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    library.JLINK_HSS_Read.restype = ctypes.c_int32
    library.JLINK_HSS_Stop.restype = ctypes.c_int32
    library.JLINKARM_SWO_Config.argtypes = [ctypes.c_char_p]
    library.JLINKARM_SWO_Config.restype = ctypes.c_int32
    library.JLINKARM_SWO_EnableTarget.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32, ctypes.c_uint32]
    library.JLINKARM_SWO_EnableTarget.restype = ctypes.c_int32
    library.JLINKARM_SWO_Read.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32)]
    library.JLINKARM_SWO_Read.restype = ctypes.c_int32
    library.JLINKARM_SWO_Control.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
    library.JLINKARM_SWO_Control.restype = ctypes.c_int32
    return library


def list_serials(library):
    infos = (EmuConnectInfo * 10)()
    result = library.JLINKARM_EMU_GetList(1, ctypes.byref(infos), 10)
    if result < 0:
        return []
    serials = []
    for item in infos:
        if item.SerialNumber:
            serials.append(str(item.SerialNumber))
    return serials


def list_device_names(library, limit=20000):
    names = []
    info = DeviceInfo()
    for index in range(limit):
        ctypes.memset(ctypes.byref(info), 0, ctypes.sizeof(info))
        info.SizeOfStruct = ctypes.sizeof(DeviceInfo)
        if library.JLINKARM_DEVICE_GetInfo(index, ctypes.byref(info)) < 0:
            break
        if not info.sName:
            break
        name = ctypes.cast(info.sName, ctypes.c_char_p).value
        if not name:
            break
        text = name.decode("utf-8", "replace")
        if text and text not in names:
            names.append(text)
    return names


def connect(library, serial, speed_khz, device):
    try:
        serial_number = int(serial)
    except (TypeError, ValueError) as exc:
        raise ValueError("Could not connect to the selected probe") from exc
    if library.JLINKARM_EMU_SelectByUSBSN(serial_number) < 0:
        raise ValueError("Could not connect to the selected probe")
    library.JLINKARM_Open()
    library.JLINKARM_SetSpeed(min(50000, max(1, int(speed_khz))))
    if library.JLINKARM_TIF_Select(TIF_SWD) < 0:
        library.JLINKARM_Close()
        raise ValueError("Could not select SWD")
    if device:
        output = ctypes.create_string_buffer(256)
        library.JLINKARM_ExecCommand(("Device = " + device).encode(), output, 256)
    if library.JLINKARM_Connect() < 0:
        library.JLINKARM_Close()
        raise ValueError("Could not connect to the target!")
