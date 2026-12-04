# SPDX-License-Identifier: GPL-2.0-or-later
# Uses the VerseFloo dock in one running copy of OBS (Windows), for tests. It uses Windows UI Automation,
# the same system screen readers use. It never moves the mouse or types, and it only touches and takes
# pictures of windows that belong to the process given.
#
#   obs_ui.ps1 <process ID> dump [text]         list the controls whose ID or name contains the text
#   obs_ui.ps1 <process ID> text <control>      print a control's text ("<missing>" if it is not there)
#   obs_ui.ps1 <process ID> click <control>     press a button
#   obs_ui.ps1 <process ID> set <control> <v>   put text in a field
#   obs_ui.ps1 <process ID> menu <menu> <item>  choose a menu item, such as: menu Docks VerseFloo
#   obs_ui.ps1 <process ID> select <list> <item>  choose the first item whose name contains <item>, in a list or drop-down
#   obs_ui.ps1 <process ID> shot <file.png> [title]   save a picture of the window with that title
param(
    [Parameter(Mandatory)][int]$ProcessId,
    [Parameter(Mandatory)][ValidateSet('dump', 'text', 'click', 'set', 'menu', 'select', 'shot')][string]$Action,
    [string]$Target = '',
    [string]$Value = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Win {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][Win]::SetProcessDPIAware()

$ae = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$mine = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, $ProcessId)
$windows = @($ae::RootElement.FindAll($scope::Children, $mine))
if ($windows.Count -eq 0) { throw "Process $ProcessId has no windows" }

function Get-Controls {
    # one request for every property, because one at a time is very slow
    $cache = New-Object System.Windows.Automation.CacheRequest
    foreach ($p in $ae::AutomationIdProperty, $ae::NameProperty, $ae::ControlTypeProperty, $ae::IsEnabledProperty, $ae::IsOffscreenProperty) { $cache.Add($p) }
    $active = $cache.Activate()
    try {
        foreach ($w in $windows) {
            $w.FindAll($scope::Subtree, $mine)
        }
    }
    finally { $active.Dispose() }
}

function Find-Control([string]$name) {
    # Qt's automation IDs are the object names from the window down, joined with dots
    Get-Controls | Where-Object { $id = $_.Cached.AutomationId; $id -eq $name -or $id.EndsWith(".$name") } | Select-Object -First 1
}

function Invoke-Control($element) {
    $pattern = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke(); return }
    if ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Toggle(); return }
    if ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) { $pattern.Expand(); return }
    throw 'This control cannot be pressed'
}

switch ($Action) {
    'dump' {
        Get-Controls | Where-Object { "$($_.Cached.AutomationId) $($_.Cached.Name)" -like "*$Target*" } | ForEach-Object {
            "$($_.Cached.ControlType.ProgrammaticName) | $($_.Cached.AutomationId) | $($_.Cached.Name) | enabled=$($_.Cached.IsEnabled)"
        }
    }
    'text' {
        $c = Find-Control $Target
        if ($null -eq $c -or $c.Cached.IsOffscreen -and $c.Cached.Name -eq '') { '<missing>' } else { $c.Cached.Name }
    }
    'click' {
        $c = Find-Control $Target
        if ($null -eq $c) { throw "No control called $Target" }
        if (-not $c.Cached.IsEnabled) { throw "$Target is turned off" }
        Invoke-Control $c
    }
    'set' {
        $c = Find-Control $Target
        if ($null -eq $c) { throw "No control called $Target" }
        $c.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
    }
    'menu' {
        $type = [System.Windows.Automation.ControlType]::MenuItem
        foreach ($name in $Target, $Value) {
            $item = $null
            for ($i = 0; $i -lt 20 -and $null -eq $item; $i++) {
                $windows = @($ae::RootElement.FindAll($scope::Children, $mine)) # an open menu is its own window
                $item = Get-Controls | Where-Object { $_.Cached.ControlType -eq $type -and $_.Cached.Name.Replace('&', '') -eq $name } | Select-Object -First 1
                if ($null -eq $item) { Start-Sleep -Milliseconds 100 }
            }
            if ($null -eq $item) { throw "No menu item called $name" }
            # pressing a menu does nothing; it has to be expanded
            if ($name -eq $Target) { $item.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() }
            else { Invoke-Control $item }
        }
    }
    'select' {
        $c = Find-Control $Target
        if ($null -eq $c) { throw "No control called $Target" }
        if (-not $c.Cached.IsEnabled) { throw "$Target is turned off" }
        $expand = $null
        if ($c.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expand)) {
            $expand.Expand() # a drop-down's list is its own window, so look for windows again
            Start-Sleep -Milliseconds 300
            $windows = @($ae::RootElement.FindAll($scope::Children, $mine))
        }
        $type = [System.Windows.Automation.ControlType]::ListItem
        # a drop-down's items are in its own window; a list's are inside it
        $candidates = if ($null -ne $expand) { Get-Controls | ForEach-Object { $_.Cached } } else { $c.FindAll($scope::Subtree, $mine) | ForEach-Object { $_.Current } }
        $names = @($candidates | Where-Object { $_.ControlType -eq $type } | ForEach-Object { $_.Name })
        $item = $null
        foreach ($e in @(if ($null -ne $expand) { Get-Controls } else { $c.FindAll($scope::Subtree, $mine) })) {
            $info = if ($null -ne $expand) { $e.Cached } else { $e.Current }
            if ($info.ControlType -eq $type -and $info.Name -like "*$Value*") { $item = $e; break }
        }
        if ($null -eq $item) {
            if ($null -ne $expand) { $expand.Collapse() }
            throw "No item called $Value in $Target (items: $($names -join '; '))"
        }
        $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
        if ($null -ne $expand) { $expand.Collapse() }
        "selected $Value"
    }
    'shot' {
        # a floating dock is listed inside the main window, not beside it
        $type = [System.Windows.Automation.ControlType]::Window
        $window = Get-Controls | Where-Object { $_.Cached.ControlType -eq $type -and $_.Cached.Name -like "*$Value*" -and $_.Current.NativeWindowHandle } | Select-Object -First 1
        if ($null -eq $window) { throw "No window called $Value" }
        $handle = [IntPtr]$window.Current.NativeWindowHandle
        $r = New-Object Win+Rect
        [void][Win]::GetWindowRect($handle, [ref]$r)
        $bitmap = New-Object System.Drawing.Bitmap(($r.R - $r.L), ($r.B - $r.T))
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $dc = $graphics.GetHdc()
        # 2 includes content drawn by the graphics card. This asks the window to draw itself, so other
        # windows are never in the picture.
        $ok = [Win]::PrintWindow($handle, $dc, 2)
        $graphics.ReleaseHdc($dc)
        $graphics.Dispose()
        if (-not $ok) { throw 'The window could not be drawn' }
        $bitmap.Save($Target, [System.Drawing.Imaging.ImageFormat]::Png)
        $bitmap.Dispose()
        "saved $Target"
    }
}
