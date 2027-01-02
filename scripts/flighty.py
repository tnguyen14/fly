"""Export personal Flighty segments on macOS with Python 3.9+.

Open Flighty and let it sync, then run from the repository root:
    python3 scripts/flighty.py
    python3 scripts/flighty.py --push

Choose your profile on first use. Review flights.json under
~/Library/Application Support/FlightyExport before pushing. Remove profile.json
in that directory to choose again. Keep both files private.

--push reads the current database again. Supply the Lists API access token
from the fly account menu at the hidden prompt or via LISTS_TOKEN.
The existing fly/flighty list must allow reads and writes. Only changed
segments are sent after confirmation (--yes skips the prompt). Records
missing locally remain in Lists. Avoid concurrent edits during bulk writes.
No reservation codes, notes, or credentials are exported.

Run tests with python3 -m unittest discover -s scripts -p test_flighty.py
"""
import argparse, getpass, hashlib, json, os, sqlite3, tempfile, sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request
from zoneinfo import ZoneInfo

HOME = Path.home()
DB = HOME/'Library/Containers/com.flightyapp.flighty/Data/Documents/MainFlightyDatabase.db'
ROOT = HOME/'Library/Application Support/FlightyExport'
API = 'https://lists.cloud.tridnguyen.com'
DEST = '/fly/flighty/items'
SQL = """
SELECT u.flightId AS flighty_id, u.isArchived AS archived,
 f.id AS matched, f.deleted AS removed, f.isCancelled AS cancelled,
 a.iata AS airline, f.number AS flight_number,
 d.iata AS "from", s.iata AS "to", r.iata AS actual_destination,
 d.timeZoneIdentifier AS departure_zone, s.timeZoneIdentifier AS arrival_zone,
 f.departureScheduleGateOriginal AS scheduled_departure,
 f.arrivalScheduleGateOriginal AS scheduled_arrival,
 f.departureScheduleGateActual AS actual_departure,
 f.arrivalScheduleGateActual AS actual_arrival,
 f.departureScheduleRunwayActual AS takeoff, f.arrivalScheduleRunwayActual AS landing,
 f.equipmentTailNumber AS registration, f.equipmentIata AS aircraft,
 t.seatNumber AS seat, t.cabinClass AS cabin, t.flightReason AS purpose
FROM UserFlight u LEFT JOIN Flight f ON f.id=u.flightId
LEFT JOIN Airport d ON d.id=f.departureAirportId
LEFT JOIN Airport s ON s.id=f.scheduledArrivalAirportId
LEFT JOIN Airport r ON r.id=f.actualArrivalAirportId
LEFT JOIN Airline a ON a.id=f.airlineId
LEFT JOIN Ticket t ON t.userId=u.userId AND t.flightId=u.flightId AND t.deleted IS NULL
WHERE u.userId=? AND u.isMyFlight=1 AND u.deleted IS NULL AND u.isRandom=0
ORDER BY scheduled_departure,u.flightId
"""

def export(db, uid):
    rows = []
    if db.execute('SELECT count(*) FROM UserManualFlight WHERE userId=? AND isMyFlight=1 AND deleted IS NULL',(uid,)).fetchone()[0]:
        raise ValueError('Custom flights detected. Extend the exporter before syncing.')
    for row in db.execute(SQL,(uid,)):
        x = dict(row)
        if not x.pop('matched'):
            raise ValueError('Missing flight data. Let Flighty sync and retry.')
        if x.pop('removed') is not None:
            continue
        x['id']='flighty-'+hashlib.sha256((uid+'\0'+x['flighty_id']).encode()).hexdigest()
        for key in ('archived','cancelled'):
            x[key]=bool(x[key])
        for key in ('scheduled_departure','scheduled_arrival','actual_departure','actual_arrival','takeoff','landing'):
            if x[key] is None:
                continue
            dt=datetime.fromtimestamp(x[key],timezone.utc)
            x[key]=dt.isoformat().replace('+00:00','Z')
            if key=='scheduled_departure' and x['departure_zone']:
                local=dt.astimezone(ZoneInfo(x['departure_zone']))
                x.update(date=local.date().isoformat(),sched_dep=local.strftime('%H:%M'))
        rows.append(x)
    if not rows:
        raise ValueError('No eligible flights. Previous export preserved.')
    return rows

def save(path, data):
    with tempfile.NamedTemporaryFile(mode='w',dir=ROOT,delete=False) as tmp:
        json.dump(data,tmp,indent=2)
    os.replace(tmp.name,path)

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def sync(rows, api, yes):
    old={x['id']:x for x in api(DEST)}
    pending=[]
    for x in rows:
        before=old.get(x['id'],{})
        if before and before.get('flighty_id')!=x['flighty_id']:
            raise ValueError('Unexpected item ID collision')
        merged={**before,**x}
        if merged!=before:
            pending.append(merged)
    print('fly/flighty:',len(pending),'new or changed;',len(old.keys()-{x['id'] for x in rows}),'remote-only retained.')
    if not pending: return
    if not yes and input('Update fly/flighty? [y/N] ').lower()!='y':
        return
    for i in range(0,len(pending),100):
        if not api(DEST+'/bulk',pending[i:i+100]).get('success'):
            raise ValueError('Batch failed. Rerun to reconcile.')
    check={x['id']:x for x in api(DEST)}
    if any(check.get(x['id'])!=x for x in pending):
        raise ValueError('Read-back verification failed.')
    print('Verified',len(pending),'writes.')

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--push',action='store_true')
    p.add_argument('--yes',action='store_true',help='Skip upload confirmation')
    args=p.parse_args()
    ROOT.mkdir(parents=True,exist_ok=True,mode=0o700)
    profile=ROOT/'profile.json'
    db=sqlite3.connect(DB.as_uri()+'?mode=ro',uri=True,timeout=10)
    db.row_factory=sqlite3.Row
    db.execute('BEGIN')
    if not profile.exists():
        users=list(db.execute("""SELECT p.userId,p.fullName,count(*) FROM Profile p JOIN UserFlight u USING(userId)
           WHERE u.deleted IS NULL AND u.isMyFlight=1 GROUP BY p.userId ORDER BY count(*) DESC"""))
        for i,(_,name,count) in enumerate(users,1):
            print(i,name,count)
        choice=int(input('Choose your own profile number: '))
        if not 1<=choice<=len(users): raise ValueError('Invalid profile')
        uid=users[choice-1][0]
    else:
        uid=json.loads(profile.read_text())
    rows=export(db,uid)
    db.close()
    if not profile.exists(): save(profile,uid)
    path=ROOT/'flights.json'
    save(path,rows)
    print(len(rows),'segments,',sum(x['archived'] for x in rows),'archived. Saved',path)
    if args.push:
        token=os.getenv('LISTS_TOKEN') or getpass.getpass('Lists API access token (hidden): ').strip()
        opener=build_opener(NoRedirect)
        def api(route,body=None):
            req=Request(API+route,data=json.dumps(body).encode() if body is not None else None,
                headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
            with opener.open(req,timeout=45) as res:
                return json.load(res)
        sync(rows,api,args.yes)

if __name__=='__main__':
    try: main()
    except Exception as exc: sys.exit(str(exc))
