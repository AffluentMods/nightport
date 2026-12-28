// Put in front of node-pty's source by build-linux.sh, so the terminal also opens on a Linux older than
// the one it is built on. glibc 2.42 gave the two functions that set a terminal's speed a new version and
// the speeds new numbers; bound to those, the file doesn't load on Ubuntu 24.04 or Debian 12.
#ifdef __linux__
#include <termios.h>
#if defined(__GLIBC__) && defined(__x86_64__) && (__GLIBC__ > 2 || (__GLIBC__ == 2 && __GLIBC_MINOR__ >= 42))
__asm__(".symver cfsetispeed, cfsetispeed@GLIBC_2.2.5");
__asm__(".symver cfsetospeed, cfsetospeed@GLIBC_2.2.5");
// The number the old functions know it by, as in the kernel's own header.
#undef B38400
#define B38400 0000017
#endif
#endif
