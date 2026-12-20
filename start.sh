#!/bin/sh
cd "$(dirname "$0")"
echo "Starting Korean Street Food on http://localhost:3000 ..."
(sleep 2; (open http://localhost:3000 || xdg-open http://localhost:3000) >/dev/null 2>&1) &
npm start
