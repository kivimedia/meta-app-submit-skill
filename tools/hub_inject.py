"""Use hub.js inject_file_to_tab to inject video into Meta portal file input."""
import socket, json, uuid, sys, time

TAB_ID = int(sys.argv[1]) if len(sys.argv) > 1 else 1820245921
VIDEO = sys.argv[2] if len(sys.argv) > 2 else 'ads'  # 'ads' or 'biz'

VIDEO_PATHS = {
    'ads': r'C:\Users\raviv\AppData\Local\Temp\videoserve\ads.mp4',
    'biz': r'C:\Users\raviv\AppData\Local\Temp\videoserve\biz.mp4',
}
filePath = VIDEO_PATHS[VIDEO]
videoName = f'{VIDEO}.mp4'

HUB_PORT = 18765
session_id = f'py-inject-{uuid.uuid4().hex[:8]}'

print(f'Connecting to hub:{HUB_PORT} as {session_id}')
sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
sock.connect(('127.0.0.1', HUB_PORT))
sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

def send(msg):
    sock.sendall((json.dumps(msg) + '\n').encode())

def recv_line(timeout=10):
    buf = b''
    sock.settimeout(timeout)
    try:
        while b'\n' not in buf:
            c = sock.recv(65536)
            if not c:
                break
            buf += c
    except socket.timeout:
        pass
    return buf.decode().strip()

# Register
send({'type': 'register_mcp_client', 'sessionId': session_id})
ack = recv_line(5)
print(f'Ack: {ack}')

# List sessions
req_id = str(uuid.uuid4())
send({'type': 'list_sessions', 'id': req_id})
sessions_resp = recv_line(5)
print(f'Sessions: {sessions_resp}')

# Inject file
print(f'\nInjecting {filePath} -> tab {TAB_ID}...')
print('This will take a while (7.7MB needs ~130 chunks)...')
inject_id = str(uuid.uuid4())
send({
    'type': 'inject_file_to_tab',
    'id': inject_id,
    'args': {
        'filePath': filePath,
        'tabId': TAB_ID,
        'videoName': videoName,
    }
})

print('Waiting for injection to complete (can take 2-5 minutes)...')
start = time.time()
while True:
    sock.settimeout(300)  # 5 min timeout for full injection
    try:
        buf = b''
        while b'\n' not in buf:
            c = sock.recv(65536)
            if not c:
                break
            buf += c
        line = buf.decode().strip()
        if not line:
            break
        msg = json.loads(line)
        elapsed = time.time() - start
        if msg.get('type') == 'inject_complete':
            print(f'\nSUCCESS after {elapsed:.1f}s!')
            print(f'Result: {json.dumps(msg.get("data"), indent=2)}')
            break
        elif msg.get('type') == 'inject_error':
            print(f'\nERROR after {elapsed:.1f}s: {msg.get("data")}')
            break
        else:
            print(f'  [{elapsed:.0f}s] msg type: {msg.get("type")}')
    except socket.timeout:
        print('Timeout waiting for response')
        break
    except Exception as e:
        print(f'Error: {e}')
        break

sock.close()
