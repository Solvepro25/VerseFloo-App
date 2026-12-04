// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <algorithm>
#include <functional>
#include <utility>

namespace versefloo {

/// Keeps the picture being shown and the one it replaces, and how far the fade between them has gone.
/// Used only on the graphics thread. `T` is a picture handle, where T{} means nothing is shown.
/// `destroy` is called once for every other handle given to replace(), when it is no longer needed.
template<typename T> class CrossFade {
public:
	explicit CrossFade(std::function<void(T)> destroy) : destroy_(std::move(destroy)) {}
	~CrossFade() { clear(); }
	CrossFade(const CrossFade &) = delete;
	CrossFade &operator=(const CrossFade &) = delete;

	/// Fades to `next`, or changes at once when `milliseconds` is 0. Fading to T{} hides the picture.
	void replace(T next, int milliseconds)
	{
		// when a fade is interrupted, continue from whichever picture is easier to see
		if (amount_ < 0.5f) {
			drop(current_);
		} else {
			drop(previous_);
			previous_ = current_;
		}
		current_ = next;
		seconds_ = float(std::max(0, milliseconds)) / 1000;
		amount_ = 0;
		if (milliseconds <= 0)
			finish();
	}

	/// Call once for each frame, with the time since the last one.
	void tick(float seconds)
	{
		if (amount_ >= 1)
			return;
		amount_ += std::max(0.0f, seconds) / seconds_;
		if (amount_ >= 1)
			finish();
	}

	/// Destroys both pictures and shows nothing.
	void clear()
	{
		drop(previous_);
		drop(current_);
		amount_ = 1;
	}

	T previous() const { return previous_; }
	T current() const { return current_; }
	/// 0 shows only previous(), and 1 shows only current().
	float amount() const { return amount_; }
	bool visible() const { return previous_ != T{} || current_ != T{}; }

private:
	void drop(T &picture)
	{
		if (const T old = std::exchange(picture, T{}); old != T{})
			destroy_(old);
	}
	void finish()
	{
		amount_ = 1;
		drop(previous_);
	}

	std::function<void(T)> destroy_;
	T previous_{};
	T current_{};
	float seconds_ = 0;
	float amount_ = 1;
};

} // namespace versefloo
