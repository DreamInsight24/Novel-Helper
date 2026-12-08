@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
cd /d "%~dp0"

rem ============================================================
rem  NovelHelper 源码启动器（Windows）
rem
rem  从仓库克隆下来只有源码：没有 .venv，也没装依赖。
rem  这个脚本按需做三件事：找到 Python → 建好 .venv 并装依赖（装之前先问 y/N）→ 启动。
rem
rem  用法：
rem    run.bat                 打开桌面窗口
rem    run.bat --no-window     只启动本地服务（控制台里会打印地址）
rem    run.bat --port 9000     指定端口
rem    run.bat --debug         开发者调试模式（数据隔离在 app\debug）
rem    run.bat --reinstall     强制重装依赖（只有这个参数由脚本吞掉，其余原样传给 run.py）
rem
rem  注意：批处理里别在 if (...) 块中使用 exit /b 返回失败码——cmd 会把块当成一条
rem  复合命令，退出码会变成 0。这里统一用 goto 跳到文件末尾的标签再 exit。
rem ============================================================

set "VENV=.venv"
set "PYEXE=%VENV%\Scripts\python.exe"
set "REQ=app\requirements.txt"
set "MINVER=310"

rem  双击（不带参数）时结尾停一下，方便看报错；带参数（自动化、CI）直接带退出码返回。
set "INTERACTIVE="
if "%~1"=="" set "INTERACTIVE=1"

echo ============================================================
echo  NovelHelper 源码启动器
echo  仓库里不含 .venv 与已装依赖，本脚本会按需创建并安装。
echo ============================================================
echo.

rem ---------- 1/3 找可用的 Python ----------
set "LAUNCHER="
py -3 -V >nul 2>nul
if not errorlevel 1 set "LAUNCHER=py -3"
if defined LAUNCHER goto :have_launcher
python -V >nul 2>nul
if not errorlevel 1 set "LAUNCHER=python"
if not defined LAUNCHER goto :no_python
:have_launcher

for /f "delims=" %%v in ('%LAUNCHER% -c "import sys;print(sys.version_info[0]*100+sys.version_info[1])" 2^>nul') do set "PYNUM=%%v"
if not defined PYNUM goto :no_python
if %PYNUM% LSS %MINVER% goto :old_python
for /f "delims=" %%v in ('%LAUNCHER% -V 2^>^&1') do echo [1/3] 使用 %%v（%LAUNCHER%）
echo        仓库根目录：%CD%

rem ---------- 2/3 虚拟环境与依赖 ----------
set "FORCE="
if /i not "%~1"=="--reinstall" goto :args_kept
set "FORCE=1"
shift
:args_kept

set "NEED_INSTALL=%FORCE%"
if not exist "%PYEXE%" goto :make_venv
echo [2/3] 已有虚拟环境 %VENV%
if "%NEED_INSTALL%"=="1" goto :ask_install
"%PYEXE%" -c "import yaml, webview" >nul 2>nul
if errorlevel 1 goto :ask_install
echo        依赖已就绪，跳过安装。
goto :launch

:make_venv
if exist "%VENV%" echo [2/3] 检测到不完整的 %VENV%，重新创建…
if not exist "%VENV%" echo [2/3] 未找到 %VENV%，正在创建虚拟环境…
%LAUNCHER% -m venv "%VENV%"
if errorlevel 1 goto :venv_failed
set "NEED_INSTALL=1"

:ask_install
echo.
echo        需要安装运行依赖（清单：%REQ%）：
echo          - PyYAML          配置与本地化
echo          - pywebview       桌面窗口（只跑 --no-window 时可以不装）
echo          - openai          可选，安装后走官方 SDK，否则回退标准库
echo.
set "ANSWER="
set /p "ANSWER=现在安装吗？[y/N] "
if /i "!ANSWER!"=="y" goto :do_install
goto :install_skipped

:do_install
echo.
echo        正在安装依赖，首次会下载几十 MB，请稍候…
rem pip 自身升级失败不影响安装，静默处理即可
"%PYEXE%" -m pip install --upgrade pip >nul 2>nul
"%PYEXE%" -m pip install -r "%REQ%"
if errorlevel 1 goto :install_failed
echo        依赖安装完成。

rem ---------- 3/3 启动 ----------
:launch
set "PASSARGS="
:collect_args
if "%~1"=="" goto :args_done
set "PASSARGS=%PASSARGS% %1"
shift
goto :collect_args
:args_done
echo [3/3] 启动 NovelHelper…
echo.
"%PYEXE%" app\run.py%PASSARGS%
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" goto :run_failed
echo 已退出。
if defined INTERACTIVE pause
exit /b 0

:run_failed
echo [退出码 %CODE%] 未能正常启动。常见原因：
echo   - 缺少 Microsoft Edge WebView2 Runtime（窗口模式必需；只跑服务可加 --no-window）
echo   - 端口被占用（换 --port，或删掉配置里的固定端口、改用自动端口）
echo   - 详细错误见上方输出与 log\ 目录
if defined INTERACTIVE pause
exit /b %CODE%

:install_skipped
echo.
echo [跳过] 未安装依赖，暂时无法启动。之后可以：
echo        run.bat                                            再次运行本脚本
echo        "%PYEXE%" -m pip install -r %REQ%
echo.
if defined INTERACTIVE pause
exit /b 1

:no_python
echo [错误] 没有找到可用的 Python。
echo        请先安装 Python 3.10 或更高版本：https://www.python.org/downloads/windows/
echo        安装时勾选 “Add python.exe to PATH”，装好后重新运行本脚本。
echo.
if defined INTERACTIVE pause
exit /b 1

:old_python
echo [错误] 当前 Python 版本低于 3.10，本程序需要 3.10 或更高。
echo        可以先用 py -3.12 这类启动器装一个新版本，再重新运行本脚本。
echo.
if defined INTERACTIVE pause
exit /b 1

:venv_failed
echo [错误] 创建虚拟环境失败：%VENV%
echo        请确认当前目录可写，并且 Python 自带 venv 模块（官方安装包默认包含）。
echo.
if defined INTERACTIVE pause
exit /b 1

:install_failed
echo.
echo [错误] 依赖安装失败。可以先排查网络，或改用镜像重试：
echo        "%PYEXE%" -m pip install -r %REQ% -i https://pypi.tuna.tsinghua.edu.cn/simple
echo        装好后再运行 run.bat。
echo.
if defined INTERACTIVE pause
exit /b 1
