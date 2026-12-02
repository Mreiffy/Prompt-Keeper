//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

func launch() error {
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	root := filepath.Dir(executable)
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	appData, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	dataRoot := filepath.Join(appData, "Prompt Keeper")
	if err = os.MkdirAll(dataRoot, 0700); err != nil {
		return err
	}
	log, err := os.OpenFile(filepath.Join(dataRoot, "server.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer log.Close()
	args := []string{filepath.Join(root, "app", "server.mjs")}
	if len(os.Args) == 1 || os.Args[1] != "--no-browser" {
		args = append(args, "--open")
	}
	app := exec.Command(filepath.Join(root, "runtime", "node.exe"), args...)
	app.Dir = home
	app.Env = append(os.Environ(), "PROMPT_KEEPER_HOST=127.0.0.1", "PROMPT_KEEPER_PACKAGED=windows")
	if os.Getenv("PROMPT_KEEPER_DATA_DIR") == "" {
		app.Env = append(app.Env, "PROMPT_KEEPER_DATA_DIR="+filepath.Join(dataRoot, "data"))
	}
	app.Stdout, app.Stderr = log, log
	app.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err = app.Run(); err != nil {
		return fmt.Errorf("%w\n\nSee %s for details.", err, log.Name())
	}
	return nil
}

func main() {
	if err := launch(); err != nil {
		message, _ := syscall.UTF16PtrFromString("Prompt Keeper could not start.\n\n" + err.Error())
		title, _ := syscall.UTF16PtrFromString("Prompt Keeper")
		syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(title)), 0x10)
		os.Exit(1)
	}
}
