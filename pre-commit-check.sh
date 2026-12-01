#!/bin/bash
# Pre-commit test script

echo "Running pre-commit checks..."

# 1. Syntax check
echo "1. Checking JavaScript syntax..."
node -c server.js || {
  echo "❌ Syntax error in server.js"
  exit 1
}
echo "✓ Syntax OK"

# 2. Check for common duplicate patterns
echo "2. Checking for duplicate res.render calls..."
if grep -n "res.render('dashboard'" server.js | wc -l | grep -q "^[2-9]"; then
  echo "⚠️  WARNING: Multiple res.render('dashboard') calls found:"
  grep -n "res.render('dashboard'" server.js
  echo "This might be a duplicate - please check manually"
fi

# 3. Try to start server (with timeout)
echo "3. Testing server startup..."
timeout 5 npm start > /tmp/server-test.log 2>&1 &
SERVER_PID=$!
sleep 3

if ps -p $SERVER_PID > /dev/null; then
  echo "✓ Server started successfully"
  kill $SERVER_PID 2>/dev/null
else
  echo "❌ Server failed to start. Log:"
  cat /tmp/server-test.log
  exit 1
fi

echo ""
echo "✅ All checks passed!"
