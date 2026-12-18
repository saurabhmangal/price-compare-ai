@echo off
rem Re-run itself minimised so this window does not cover Chrome while the demo is filmed.
if not "%~1"=="min" (start "" /min cmd /c ""%~f0" min" & exit /b)
rem Demo for the assignment video. Leave Chrome in front and do not use the computer until the last step opens.
title Price Compare AI demo - keep this window open
echo Step 1 of 4: one LLM pick search on Claude Haiku (streaming + validation)
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" "chrome-extension://igcmfadgokmcnledogjhnfmdiipifkkl/compare.html?q=Sparx%%20Men%%20Sandals&mode=llm&model=haiku&rf=0"
timeout /t 75 /nobreak
echo Step 2 of 4: same, with the first reply spoiled on purpose to show the retry
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" "chrome-extension://igcmfadgokmcnledogjhnfmdiipifkkl/compare.html?q=American%%20Tourister%%20Backpack&mode=llm&model=haiku&rf=0&demo=retry"
timeout /t 75 /nobreak
echo Step 3 of 4: two-model test, 5 products on Haiku and Sonnet (about 5 minutes)
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" "chrome-extension://igcmfadgokmcnledogjhnfmdiipifkkl/aitest.html?autorun=new&models=haiku,sonnet"
timeout /t 480 /nobreak
echo Step 4 of 4: usage and cost page
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" "chrome-extension://igcmfadgokmcnledogjhnfmdiipifkkl/usage.html"
echo Done. You can close this window.
pause
