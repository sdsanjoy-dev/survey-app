#!/usr/bin/env bash
# Integration checks against a running server. Starts its own mock Anthropic API and two servers.
set -u
cd "$(dirname "$0")/.."
LOG=$(mktemp -d)
rm -rf data
node tests/mock-anthropic.mjs > "$LOG/mock.log" 2>&1 &
PORT=4000 AUTH_RATE_LIMIT=1000 ALLOW_REGISTRATION=true ANTHROPIC_API_KEY=test-key ANTHROPIC_BASE_URL=http://localhost:4100 PGLITE_DIR=./data/main node server/src/index.js > "$LOG/server.log" 2>&1 &
PORT=4001 AUTH_RATE_LIMIT=1000 ALLOW_REGISTRATION=true PGLITE_DIR=./data/nokey node server/src/index.js > "$LOG/server2.log" 2>&1 &
PORT=4003 PGLITE_DIR=./data/closed node server/src/index.js > "$LOG/server4.log" 2>&1 &
PORT=4004 PGLITE_DIR=./data/lock node server/src/index.js > "$LOG/server5.log" 2>&1 &
PORT=4002 ALLOW_REGISTRATION=true TURNSTILE_SITE_KEY=site-key TURNSTILE_SECRET_KEY=secret TURNSTILE_VERIFY_URL=http://localhost:4100/siteverify PGLITE_DIR=./data/ts node server/src/index.js > "$LOG/server3.log" 2>&1 &
for port in 4000 4001 4002 4003 4004; do
  for i in $(seq 1 60); do
    curl -s -o /dev/null localhost:$port/api/auth/me && break
    sleep 1
  done
done

B=localhost:4000; J=/tmp/jar.txt; rm -f $J
pass=0; fail=0
check(){ if [ "$2" = "$3" ]; then echo "PASS $1"; pass=$((pass+1)); else echo "FAIL $1 (got '$2', want '$3')"; fail=$((fail+1)); fi; }
jget(){ node -pe "$1" 2>/dev/null; }

curl -s -c $J -o /dev/null -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"email":"owner@example.com","password":"password123"}'
ID=$(curl -s -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"Canteen","questions":[
 {"id":"sat","type":"likert","text":"Satisfaction","required":true,"min":1,"max":5},
 {"id":"meal","type":"single_choice","text":"Meal","options":[{"value":"b","label":"Breakfast"},{"value":"l","label":"Lunch"}]},
 {"id":"dept","type":"single_choice","text":"Department","isAttribute":true,"options":[{"value":"ops","label":"Ops"},{"value":"hr","label":"HR"}]},
 {"id":"note","type":"text","text":"Comments"}]}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b $J -X POST $B/api/surveys/$ID/publish >/dev/null
NOW=$(node -e 'console.log(Date.now()-5000)')
sub(){ curl -s -o /dev/null -w "%{http_code}" -X POST $B/api/public/surveys/$ID/responses -H 'Content-Type: application/json' -d "$1"; }

check "bot without startedAt gets 201" "$(sub '{"answers":{"sat":5,"meal":"l","dept":"ops","note":"spam"}}')" "201"
check "bot with honeypot gets 201" "$(sub "{\"answers\":{\"sat\":5,\"meal\":\"l\",\"dept\":\"ops\",\"note\":\"spam\"},\"startedAt\":$NOW,\"website\":\"http://spam\"}")" "201"
check "bot too fast gets 201" "$(sub "{\"answers\":{\"sat\":5},\"startedAt\":$(node -e 'console.log(Date.now())')}")" "201"
check "real response 1" "$(sub "{\"answers\":{\"sat\":5,\"meal\":\"l\",\"dept\":\"ops\",\"note\":\"great food, great service\"},\"startedAt\":$NOW}")" "201"
sub "{\"answers\":{\"sat\":3,\"meal\":\"l\",\"dept\":\"hr\",\"note\":\"food was cold\"},\"startedAt\":$NOW}" >/dev/null
sub "{\"answers\":{\"sat\":1,\"meal\":\"b\",\"dept\":\"ops\",\"note\":\"service was slow\"},\"startedAt\":$NOW}" >/dev/null
check "stored responses exclude bots (3)" "$(curl -s -b $J $B/api/surveys/$ID/responses | jget 'JSON.parse(require("fs").readFileSync(0)).length')" "3"
check "attribute filter dept=ops" "$(curl -s -b $J "$B/api/surveys/$ID/report?attr_dept=ops" | jget 'JSON.parse(require("fs").readFileSync(0)).totalResponses')" "2"

THEMES=$(curl -s -b $J "$B/api/surveys/$ID/themes?question=note")
check "themes: analysed count" "$(echo $THEMES | jget 'JSON.parse(require("fs").readFileSync(0)).analysed')" "3"
check "themes: first theme count (bogus id dropped)" "$(echo $THEMES | jget 'JSON.parse(require("fs").readFileSync(0)).themes[0].count')" "2"
check "themes: first call not cached" "$(echo $THEMES | jget 'JSON.parse(require("fs").readFileSync(0)).cached')" "false"
check "themes: second call cached" "$(curl -s -b $J "$B/api/surveys/$ID/themes?question=note" | jget 'JSON.parse(require("fs").readFileSync(0)).cached')" "true"
check "themes on scale question rejected" "$(curl -s -o /dev/null -w '%{http_code}' -b $J "$B/api/surveys/$ID/themes?question=sat")" "400"

curl -s -c /tmp/jar2.txt -o /dev/null -X POST localhost:4001/api/auth/register -H 'Content-Type: application/json' -d '{"email":"nokey@example.com","password":"password123"}'
ID3=$(curl -s -b /tmp/jar2.txt -X POST localhost:4001/api/surveys -H 'Content-Type: application/json' -d '{"title":"nk","questions":[{"id":"n","type":"text","text":"Note"}]}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b /tmp/jar2.txt -X POST localhost:4001/api/surveys/$ID3/publish >/dev/null
curl -s -o /dev/null -X POST localhost:4001/api/public/surveys/$ID3/responses -H 'Content-Type: application/json' -d "{\"answers\":{\"n\":\"hello there\"},\"startedAt\":$NOW}"
check "themes without API key returns 503" "$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/jar2.txt "localhost:4001/api/surveys/$ID3/themes?question=n")" "503"

curl -s -b $J -D /tmp/pdfhead.txt -o /tmp/report.pdf "$B/api/surveys/$ID/report.pdf?themes=1"
check "PDF content type" "$(grep -i '^content-type' /tmp/pdfhead.txt | tr -d '\r' | cut -d' ' -f2)" "application/pdf"
check "PDF magic bytes" "$(head -c 4 /tmp/report.pdf)" "%PDF"

RID=$(curl -s -b $J $B/api/surveys/$ID/responses | jget 'JSON.parse(require("fs").readFileSync(0))[0].id')
check "owner deletes a response" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X DELETE $B/api/surveys/$ID/responses/$RID)" "200"
check "count after delete (2)" "$(curl -s -b $J $B/api/surveys/$ID/responses | jget 'JSON.parse(require("fs").readFileSync(0)).length')" "2"
curl -s -c /tmp/jar3.txt -o /dev/null -X POST $B/api/auth/register -H 'Content-Type: application/json' -d '{"email":"third@example.com","password":"password123"}'
RID2=$(curl -s -b $J $B/api/surveys/$ID/responses | jget 'JSON.parse(require("fs").readFileSync(0))[0].id')
check "other owner cannot delete (404)" "$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/jar3.txt -X DELETE $B/api/surveys/$ID/responses/$RID2)" "404"

check "unauthenticated report rejected" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/surveys/$ID/report)" "401"

for i in $(seq 1 11); do curl -s -o /dev/null -X POST localhost:4004/api/auth/login -H 'Content-Type: application/json' -d '{"email":"first@example.com","password":"wrongwrong"}'; done
check "login rate limit trips (429) at default limit" "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:4004/api/auth/login -H 'Content-Type: application/json' -d '{"email":"first@example.com","password":"wrongwrong"}')" "429"

check "owner deletes survey" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X DELETE $B/api/surveys/$ID)" "200"


# ---- Turnstile (server on 4002 has a secret; the mock accepts token "good" only)
check "config exposes site key when set" "$(curl -s localhost:4002/api/config | jget 'JSON.parse(require("fs").readFileSync(0)).turnstileSiteKey')" "site-key"
check "config hides site key when unset" "$(curl -s $B/api/config | jget 'JSON.parse(require("fs").readFileSync(0)).turnstileSiteKey')" "null"
curl -s -c /tmp/jar4.txt -o /dev/null -X POST localhost:4002/api/auth/register -H 'Content-Type: application/json' -d '{"email":"ts@example.com","password":"password123"}'
TS_ID=$(curl -s -b /tmp/jar4.txt -X POST localhost:4002/api/surveys -H 'Content-Type: application/json' -d '{"title":"TS","questions":[{"id":"n","type":"text","text":"Note"}]}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b /tmp/jar4.txt -X POST localhost:4002/api/surveys/$TS_ID/publish >/dev/null
tsub(){ curl -s -o /dev/null -w "%{http_code}" -X POST localhost:4002/api/public/surveys/$TS_ID/responses -H 'Content-Type: application/json' -d "$1"; }
check "missing Turnstile token rejected" "$(tsub "{\"answers\":{\"n\":\"hi\"},\"startedAt\":$NOW}")" "422"
check "failed Turnstile token rejected" "$(tsub "{\"answers\":{\"n\":\"hi\"},\"startedAt\":$NOW,\"turnstileToken\":\"bad\"}")" "422"
check "valid Turnstile token accepted" "$(tsub "{\"answers\":{\"n\":\"hi\"},\"startedAt\":$NOW,\"turnstileToken\":\"good\"}")" "201"
check "only the verified response stored (1)" "$(curl -s -b /tmp/jar4.txt localhost:4002/api/surveys/$TS_ID/responses | jget 'JSON.parse(require("fs").readFileSync(0)).length')" "1"
PLAIN_ID=$(curl -s -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"Plain","questions":[{"id":"n","type":"text","text":"Note"}]}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b $J -X POST $B/api/surveys/$PLAIN_ID/publish >/dev/null
check "Turnstile skipped when unconfigured (main server)" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/public/surveys/$PLAIN_ID/responses -H 'Content-Type: application/json' -d "{\"answers\":{\"n\":\"ok\"},\"startedAt\":$NOW}")" "201"
curl -s -b $J -X DELETE $B/api/surveys/$PLAIN_ID >/dev/null

# ---- Downloadable import templates
check "csv template downloads" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/import/template.csv)" "200"
check "json template downloads" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/import/template.json)" "200"
check "txt template downloads" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/import/template.txt)" "200"
check "unsupported template returns 400" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/import/template.xml)" "400"

# ---- Security regression checks
check "malformed survey body returns 400, not a crash" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"x","questions":"abc"}')" "400"
check "server still alive after malformed request" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/config)" "200"
check "malformed JSON returns 400" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{bad json')" "400"
check "unknown API path returns JSON 404" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/nope)" "404"
check "short password rejected at register" "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:4001/api/auth/register -H 'Content-Type: application/json' -d '{"email":"short@example.com","password":"abc"}')" "400"
check "invalid email rejected at register" "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:4001/api/auth/register -H 'Content-Type: application/json' -d '{"email":"not-an-email","password":"password123"}')" "400"
SEC_ID=$(curl -s -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"Sec","questions":[{"id":"n","type":"number","text":"Num"}]}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b $J -X POST $B/api/surveys/$SEC_ID/publish >/dev/null
curl -s -o /dev/null -X POST $B/api/public/surveys/$SEC_ID/responses -H 'Content-Type: application/json' -d "{\"answers\":{\"n\":5,\"injected\":\"extra data\"},\"startedAt\":$NOW}"
check "unknown answer fields are not stored" "$(curl -s -b $J $B/api/surveys/$SEC_ID/responses | jget 'Object.keys(JSON.parse(require("fs").readFileSync(0))[0].answers).join(",")')" "n"
check "non-object answers rejected" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/public/surveys/$SEC_ID/responses -H 'Content-Type: application/json' -d "{\"answers\":\"text\",\"startedAt\":$NOW}")" "422"
check "analysis route rejects non-text question" "$(curl -s -o /dev/null -w '%{http_code}' -b $J "$B/api/surveys/$SEC_ID/themes?question=n")" "400"
curl -s -b $J -X DELETE $B/api/surveys/$SEC_ID >/dev/null

# ---- Registration closes after the first owner (server on 4003 has no ALLOW_REGISTRATION)
check "first account can be created" "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:4003/api/auth/register -H 'Content-Type: application/json' -d '{"email":"first@example.com","password":"password123"}')" "201"
check "second registration is closed" "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:4003/api/auth/register -H 'Content-Type: application/json' -d '{"email":"second@example.com","password":"password123"}')" "403"
check "config reports registration closed" "$(curl -s localhost:4003/api/config | jget 'JSON.parse(require("fs").readFileSync(0)).registrationOpen')" "false"

# ---- Password reset (dev mode on 4000 prints the link to the server log)
check "forgot password answers the same for unknown email" "$(curl -s -X POST $B/api/auth/forgot -H 'Content-Type: application/json' -d '{"email":"nobody@example.com"}' | jget 'JSON.parse(require("fs").readFileSync(0)).ok')" "true"
curl -s -o /dev/null -X POST $B/api/auth/forgot -H 'Content-Type: application/json' -d '{"email":"owner@example.com"}'
LINK=$(grep -o 'http[^ ]*reset?token=[a-f0-9]*' "$LOG/server.log" | tail -1)
TOKEN=${LINK##*token=}
check "reset link was generated" "$([ -n "$TOKEN" ] && echo yes || echo no)" "yes"
check "reset with valid token succeeds" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/auth/reset -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"ResetPassword1\"}")" "200"
check "reset token cannot be reused" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/auth/reset -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"ResetPassword2\"}")" "400"
check "old password no longer works" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"owner@example.com","password":"password123"}')" "401"
check "new password works" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"owner@example.com","password":"ResetPassword1"}')" "200"
curl -s -c $J -o /dev/null -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"owner@example.com","password":"ResetPassword1"}'

# ---- Consent and retention on surveys
check "retention outside allowed options rejected" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"R","questions":[],"retentionDays":7}')" "400"
CONSENT_ID=$(curl -s -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"Consent","questions":[{"id":"n","type":"text","text":"Note"}],"consentText":"I agree my answers may be used anonymously.","retentionDays":90}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b $J -X POST $B/api/surveys/$CONSENT_ID/publish >/dev/null
check "public survey exposes consent text" "$(curl -s $B/api/public/surveys/$CONSENT_ID | jget 'JSON.parse(require("fs").readFileSync(0)).consentText')" "I agree my answers may be used anonymously."
check "submission without consent rejected" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/public/surveys/$CONSENT_ID/responses -H 'Content-Type: application/json' -d "{\"answers\":{\"n\":\"hi\"},\"startedAt\":$NOW}")" "422"
check "submission with consent accepted" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/public/surveys/$CONSENT_ID/responses -H 'Content-Type: application/json' -d "{\"answers\":{\"n\":\"hi\"},\"startedAt\":$NOW,\"consent\":true}")" "201"
curl -s -b $J -X DELETE $B/api/surveys/$CONSENT_ID >/dev/null

# ---- Backup, restore, delete
BK_ID=$(curl -s -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' -d '{"title":"Backup Me","questions":[{"id":"n","type":"text","text":"Note"}]}' | jget 'JSON.parse(require("fs").readFileSync(0)).id')
curl -s -b $J -X POST $B/api/surveys/$BK_ID/publish >/dev/null
for i in 1 2 3; do curl -s -o /dev/null -X POST $B/api/public/surveys/$BK_ID/responses -H 'Content-Type: application/json' -d "{\"answers\":{\"n\":\"answer $i\"},\"startedAt\":$NOW}"; done
curl -s -b $J $B/api/surveys/$BK_ID/backup > /tmp/backup.json
check "backup has format marker" "$(jget 'JSON.parse(require("fs").readFileSync("/tmp/backup.json","utf8")).format' )" "survey-app-backup"
check "backup contains all responses" "$(jget 'JSON.parse(require("fs").readFileSync("/tmp/backup.json","utf8")).responses.length')" "3"
check "backup requires login" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/surveys/$BK_ID/backup)" "401"
check "invalid restore file rejected" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X POST $B/api/restore -H 'Content-Type: application/json' -d '{"hello":"world"}')" "400"
RESTORED=$(curl -s -b $J -X POST $B/api/restore -H 'Content-Type: application/json' --data-binary @/tmp/backup.json)
check "restore creates a new survey" "$(echo $RESTORED | jget 'JSON.parse(require("fs").readFileSync(0)).restoredResponses')" "3"
RESTORED_ID=$(echo $RESTORED | jget 'JSON.parse(require("fs").readFileSync(0)).id')
check "restored survey is a different survey" "$([ "$RESTORED_ID" != "$BK_ID" ] && echo yes || echo no)" "yes"
check "restored survey starts as draft" "$(echo $RESTORED | jget 'JSON.parse(require("fs").readFileSync(0)).status')" "draft"
check "restored responses are kept (3)" "$(curl -s -b $J $B/api/surveys/$RESTORED_ID/responses | jget 'JSON.parse(require("fs").readFileSync(0)).length')" "3"
node -e 'const b=require("/tmp/backup.json"); b.survey.questions=[]; require("fs").writeFileSync("/tmp/bad.json", JSON.stringify(b)); b.survey.questions=[{id:"x",type:"text",text:"A"}]; require("fs").writeFileSync("/tmp/ok.json", JSON.stringify(b));'
node -e 'const big={format:"survey-app-backup",formatVersion:1,survey:{title:"Large",questions:[{id:"n",type:"text",text:"Note"}],retentionDays:365},versions:[],responses:[]}; const text="x".repeat(1000); for(let i=0;i<1500;i++) big.responses.push({survey_version:1,answers:{n:text},submitted_at:new Date().toISOString()}); require("fs").writeFileSync("/tmp/large.json", JSON.stringify(big));'
check "large backup (over 1 MB) restores" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X POST $B/api/restore -H 'Content-Type: application/json' --data-binary @/tmp/large.json)" "201"
check "normal endpoints still cap bodies at 1 MB" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X POST $B/api/surveys -H 'Content-Type: application/json' --data-binary @/tmp/large.json)" "413"
check "owner deletes survey" "$(curl -s -o /dev/null -w '%{http_code}' -b $J -X DELETE $B/api/surveys/$BK_ID)" "200"
check "deleted survey is gone" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/surveys/$BK_ID)" "404"
check "deleted survey's responses are gone" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/surveys/$BK_ID/responses)" "404"
check "restored copy survives deletion of original" "$(curl -s -o /dev/null -w '%{http_code}' -b $J $B/api/surveys/$RESTORED_ID)" "200"
curl -s -b $J -X DELETE $B/api/surveys/$RESTORED_ID >/dev/null

echo "=== $pass passed, $fail failed"
for pid in $(ps -eo pid,args | grep -E "node server/src/index.js|node tests/mock-anthropic" | grep -v grep | awk '{print $1}'); do kill $pid; done
