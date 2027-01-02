# A stand-in for the desktop's notification service on a private D-Bus, for tests/command-notices.test.cjs. Prints the
# bus address, then each notification as a line of JSON; "click <id>" on its input clicks one.
import json
import os
import sys

from gi.repository import Gio, GLib

NAME = 'org.freedesktop.Notifications'
PATH = '/org/freedesktop/Notifications'
XML = '''<node><interface name="org.freedesktop.Notifications">
<method name="Notify"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/>
<arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="as" direction="in"/>
<arg type="a{sv}" direction="in"/><arg type="i" direction="in"/><arg type="u" direction="out"/></method>
<method name="CloseNotification"><arg type="u" direction="in"/></method>
<method name="GetCapabilities"><arg type="as" direction="out"/></method>
<method name="GetServerInformation"><arg type="s" direction="out"/><arg type="s" direction="out"/>
<arg type="s" direction="out"/><arg type="s" direction="out"/></method>
<signal name="ActionInvoked"><arg type="u"/><arg type="s"/></signal>
<signal name="NotificationClosed"><arg type="u"/><arg type="u"/></signal>
</interface></node>'''

last = 0
bus = Gio.bus_get_sync(Gio.BusType.SESSION)


def say(value):
    print(json.dumps(value), flush=True)


def call(_bus, _sender, _path, _interface, method, args, invocation):
    global last
    if method == 'Notify':
        last += 1
        _app, _replaces, _icon, title, body, _actions, _hints, _timeout = args.unpack()
        say({'id': last, 'title': title, 'body': body})
        invocation.return_value(GLib.Variant('(u)', (last,)))
    elif method == 'GetCapabilities':
        invocation.return_value(GLib.Variant('(as)', (['body', 'actions'],)))
    elif method == 'GetServerInformation':
        invocation.return_value(GLib.Variant('(ssss)', ('fake', 'eloterm', '1', '1.2')))
    else:
        invocation.return_value(None)


def read(_source, _condition):
    line = sys.stdin.readline()
    if not line:
        loop.quit()
        return False
    number = int(line.split()[1])
    bus.emit_signal(None, PATH, NAME, 'ActionInvoked', GLib.Variant('(us)', (number, 'default')))
    return True


bus.register_object(PATH, Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], call, None, None)
loop = GLib.MainLoop()
Gio.bus_own_name_on_connection(bus, NAME, Gio.BusNameOwnerFlags.NONE, lambda *_: say({'address': os.environ['DBUS_SESSION_BUS_ADDRESS']}), None)
GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, read)
loop.run()
