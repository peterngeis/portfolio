/*
 * painter.c
 * The class demo's painters and frame schedules, compiled to WebAssembly for js/painter.js.
 * Build with wasm/build.sh.
 *
 * Painters take turns in rounds of one step each, standing in for the threads of the C.
 * (GitHub Pages can't send the headers wasm threads need). Each step is a random walk:
 * try a random direction, then the other seven in random order, onto a white pixel or the painter's own.
 * A painter always stands on its own color, so every color stays continuous without a neighbor check,
 * and it never runs out of moves, so the C version's backtracking stack is never used.
 */

#ifdef __wasm__
#define EXPORT(name) __attribute__((export_name(name)))
#else
#define EXPORT(name)
#endif

#define MAX_SIDE 512
#define MAX_PIXELS (MAX_SIDE * MAX_SIDE)
#define MAX_PAINTERS 16
#define MAX_FRAMES 4096
#define TAIL_FRAMES 12.0

typedef unsigned int u32;
typedef unsigned long long u64;

static const int DIRECTION_X[8] = {-1, -1, 0, 1, 1, 1, 0, -1};
static const int DIRECTION_Y[8] = {0, 1, 1, 1, 0, -1, -1, -1};

static int width, height, pixelCount, painterCount;
static signed char owner[MAX_PIXELS];          // painter per pixel, -1 = white
static int paintOrder[MAX_PIXELS];             // pixel painted at each moment
static unsigned char paintedBy[MAX_PIXELS];
static u32 roundWhenPainted[MAX_PIXELS];
static int position[MAX_PAINTERS];
static int paintedCount;
static u32 roundCount, stepCount, stepLimit;
static u64 rngState;

static int linearSchedule[MAX_FRAMES], nonlinearSchedule[MAX_FRAMES];
static int linearLength, nonlinearLength;

static u32 random32(void) {   // xorshift64
  rngState ^= rngState << 13;
  rngState ^= rngState >> 7;
  rngState ^= rngState << 17;
  return (u32)(rngState >> 32);
}

static int randomBelow(int n) {
  return (int)(((u64)random32() * (u32)n) >> 32);
}

static void paintPixel(int pixel, int painter) {
  owner[pixel] = (signed char)painter;
  paintOrder[paintedCount] = pixel;
  paintedBy[paintedCount] = (unsigned char)painter;
  roundWhenPainted[paintedCount] = roundCount;
  paintedCount++;
}

static int tryMove(int painter, int direction) {
  int x = position[painter] % width + DIRECTION_X[direction];
  int y = position[painter] / width + DIRECTION_Y[direction];
  if (x < 0 || x >= width || y < 0 || y >= height) {
    return 0;
  }
  int pixel = y * width + x;
  if (owner[pixel] < 0) {
    paintPixel(pixel, painter);
  } else if (owner[pixel] != painter) {
    return 0;
  }
  position[painter] = pixel;
  return 1;
}

static void stepPainter(int painter) {
  int firstChoice = (int)(random32() >> 29);
  if (tryMove(painter, firstChoice)) {
    return;
  }
  int order[8] = {0, 1, 2, 3, 4, 5, 6, 7};
  for (int i = 7; i > 0; --i) {
    int j = randomBelow(i + 1);
    int held = order[i]; order[i] = order[j]; order[j] = held;
  }
  for (int i = 0; i < 8; ++i) {
    if (order[i] != firstChoice && tryMove(painter, order[i])) {
      return;
    }
  }
}

// Clears the canvas and places the painters on an even grid. Returns 0, or -1 if the sizes don't fit.
// limit caps the painters' total steps: the random walk's last pixels can take a long time to find.
EXPORT("start")
int start(int side, int painters, u32 limit, u32 seedLow, u32 seedHigh) {
  if (side < 8 || side > MAX_SIDE || painters < 1 || painters > MAX_PAINTERS) {
    return -1;
  }
  width = height = side;
  pixelCount = side * side;
  painterCount = painters;
  paintedCount = 0;
  roundCount = stepCount = 0;
  stepLimit = limit;
  rngState = ((u64)seedHigh << 32 | seedLow) | 1;
  for (int i = 0; i < pixelCount; ++i) {
    owner[i] = -1;
  }
  int columns = 1;
  while (columns * columns < painters) {
    columns++;
  }
  int rows = (painters + columns - 1) / columns;
  int spacingX = width / (columns + 1);
  int spacingY = height / (rows + 1);
  for (int painter = 0; painter < painters; ++painter) {
    int x = spacingX + (painter % columns) * spacingX;
    int y = spacingY + (painter / columns) * spacingY;
    position[painter] = y * width + x;
    paintPixel(position[painter], painter);
  }
  return 0;
}

// Runs up to maxRounds rounds, so the page can stay responsive between calls.
// Returns 1 once the canvas is full or the step limit is reached.
EXPORT("run")
int run(int maxRounds) {
  for (int i = 0; i < maxRounds && paintedCount < pixelCount && stepCount < stepLimit; ++i) {
    roundCount++;
    stepCount += (u32)painterCount;
    for (int painter = 0; painter < painterCount; ++painter) {
      stepPainter(painter);
    }
  }
  return paintedCount >= pixelCount || stepCount >= stepLimit;
}

// Non-linear body frames for a given frame budget: the C version's formula without its step caps.
static int buildNonlinear(double budget, int startPixels, int write) {
  int frames = 0;
  int pixels = startPixels;
  while (pixels < paintedCount && frames < MAX_FRAMES) {
    if (write) {
      nonlinearSchedule[nonlinearLength++] = pixels;
    }
    frames++;
    double fractionPainted = (double)pixels / pixelCount;
    double framesRemaining = budget * (1.0 - fractionPainted) + TAIL_FRAMES;
    int step = (int)((pixelCount - pixels) / framesRemaining);
    pixels += step > 1 ? step : 1;
  }
  return frames;
}

// Builds schedules dependent on how many recorded pixels are drawn.
// Linear frames cover equal shares of the painters' rounds; non-linear frames are spaced by pixels painted,
// slowing near the end.
EXPORT("build_schedules")
void buildSchedules(int holdStart, int holdEnd, int targetFrames) {
  if (holdStart + holdEnd + targetFrames + 1 > MAX_FRAMES) {
    targetFrames = MAX_FRAMES - holdStart - holdEnd - 1;
  }

  // The +12 tail adds frames on top of the budget, so search for the budget that lands on targetFrames.
  double low = 0.0, high = targetFrames;
  for (int i = 0; i < 40; ++i) {
    double middle = (low + high) / 2.0;
    if (buildNonlinear(middle, painterCount, 0) > targetFrames) {
      high = middle;
    } else {
      low = middle;
    }
  }
  nonlinearLength = 0;
  for (int i = 0; i < holdStart; ++i) {
    nonlinearSchedule[nonlinearLength++] = painterCount;
  }
  buildNonlinear(low, painterCount, 1);
  for (int i = 0; i <= holdEnd; ++i) {
    nonlinearSchedule[nonlinearLength++] = paintedCount;
  }

  linearLength = 0;
  for (int i = 0; i < holdStart; ++i) {
    linearSchedule[linearLength++] = painterCount;
  }
  for (int frame = 1; frame <= targetFrames; ++frame) {
    double targetRound = (double)roundCount * frame / targetFrames;
    int first = 0, last = paintedCount;   // first pixel painted after targetRound
    while (first < last) {
      int middle = (first + last) >> 1;
      if (roundWhenPainted[middle] <= targetRound) {
        first = middle + 1;
      } else {
        last = middle;
      }
    }
    linearSchedule[linearLength++] = first;
  }
  for (int i = 0; i < holdEnd; ++i) {
    linearSchedule[linearLength++] = paintedCount;
  }
}

// Share of the rounds the last 1% of pixels took, in percent.
EXPORT("tail_share")
int tailShare(void) {
  u32 firstOfLastPercent = roundWhenPainted[(int)(paintedCount * 0.99)];
  return (int)(100.0 * (1.0 - (double)firstOfLastPercent / roundCount) + 0.5);
}

EXPORT("painted_count") int paintedCountGet(void) { return paintedCount; }
EXPORT("paint_order") int* paintOrderGet(void) { return paintOrder; }
EXPORT("painted_by") unsigned char* paintedByGet(void) { return paintedBy; }
EXPORT("linear_schedule") int* linearScheduleGet(void) { return linearSchedule; }
EXPORT("linear_length") int linearLengthGet(void) { return linearLength; }
EXPORT("nonlinear_schedule") int* nonlinearScheduleGet(void) { return nonlinearSchedule; }
EXPORT("nonlinear_length") int nonlinearLengthGet(void) { return nonlinearLength; }
