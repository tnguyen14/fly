import sqlite3
import unittest
from unittest.mock import patch

import flighty


class ExportTest(unittest.TestCase):
    def test_personal_flights(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript("""
            CREATE TABLE UserManualFlight(userId, isMyFlight, deleted);
            CREATE TABLE UserFlight(userId, flightId, isMyFlight, isArchived, isRandom, deleted);
            INSERT INTO UserFlight VALUES
              ('me','a',1,1,0,NULL), ('friend','a',1,1,0,NULL),
              ('me','b',1,1,0,4), ('me','c',0,1,0,NULL);
            CREATE TABLE Flight(id, deleted, isCancelled, number, departureAirportId,
              scheduledArrivalAirportId, actualArrivalAirportId, airlineId,
              departureScheduleGateOriginal, arrivalScheduleGateOriginal,
              departureScheduleGateActual, arrivalScheduleGateActual,
              departureScheduleRunwayActual, arrivalScheduleRunwayActual,
              equipmentTailNumber, equipmentIata);
            INSERT INTO Flight(id,isCancelled,departureAirportId,departureScheduleGateOriginal)
              VALUES ('a',0,'BOS',1798761600);
            CREATE TABLE Airline(id,iata);
            CREATE TABLE Airport(id,iata,timeZoneIdentifier);
            INSERT INTO Airport VALUES ('BOS','BOS','America/New_York');
            CREATE TABLE Ticket(userId,flightId,deleted,seatNumber,cabinClass,flightReason,pnr);
            INSERT INTO Ticket VALUES ('me','a',NULL,'1A',NULL,NULL,'private'),
              ('friend','a',NULL,'1B',NULL,NULL,NULL);
        """)
        row, = flighty.export(db, 'me')
        self.assertEqual(row['seat'], '1A')
        self.assertEqual(row['date'], '2026-12-31')
        self.assertNotIn('pnr', row)

    def test_sync(self):
        remote = {'other': {'id': 'other'}}
        batches = []

        def api(route, body=None):
            if body is None:
                self.assertEqual(route, '/fly/flighty/items')
                return list(remote.values())
            self.assertEqual(route, '/fly/flighty/items/bulk')
            batches.append(len(body))
            remote.update({x['id']: x.copy() for x in body})
            return {'success': True}

        rows = [dict(id=str(i), flighty_id=str(i)) for i in range(101)]
        with patch('builtins.input', return_value='n'):
            flighty.sync(rows, api, False)
        self.assertFalse(batches)
        flighty.sync(rows, api, True)
        flighty.sync(rows, api, True)
        remote['0']['custom'] = True
        rows[0]['seat'] = '1A'
        flighty.sync(rows, api, True)
        self.assertEqual(batches, [100, 1, 1])
        self.assertTrue(remote['0']['custom'])
        self.assertIn('other', remote)
