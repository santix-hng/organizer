import json, time, http.server, socketserver, urllib.parse
SENT, QUEUE = [], []
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, code, obj):
        raw = json.dumps(obj).encode(); self.send_response(code); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(raw)
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query)
        if u.path == '/__inject': QUEUE.append({'update_id': int(time.time() * 1000), 'message': {'chat': {'id': 111}, 'from': {'first_name': 'Fabian'}, 'text': q['text'][0]}}); return self.out(200, {})
        if u.path == '/__sent': return self.out(200, SENT)
        self.out(404, {})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        tok, method = self.path[4:].split('/', 1)
        if tok.startswith('999'): return self.out(401, {'ok': False, 'error_code': 401, 'description': 'Unauthorized'})
        if method == 'getMe': return self.out(200, {'ok': True, 'result': {'username': 'orgbot'}})
        if method == 'sendMessage': SENT.append(body); return self.out(200, {'ok': True, 'result': {'message_id': 1}})
        if method == 'getUpdates':
            end = time.time() + 1
            while time.time() < end and not QUEUE: time.sleep(0.05)
            items = [QUEUE.pop(0) for _ in range(len(QUEUE))]; return self.out(200, {'ok': True, 'result': items})
        self.out(200, {'ok': True, 'result': True})
class T(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True; allow_reuse_address = True
T(('127.0.0.1', 9911), H).serve_forever()
