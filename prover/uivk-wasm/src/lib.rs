use orchard::keys::{Diversifier, IncomingViewingKey};

/// Static scratch buffers in linear memory so JS callers need zero allocator boilerplate:
/// - `IVK_BUF`: 64-byte raw Orchard IVK (`dk[32] || ivk[32]`) extracted from ZIP 316 UIVK
/// - `DIV_BUF`: 11-byte raw diversifier `d` from the target Orchard receiver
/// - `OUT_BUF`: 43-byte derived raw Orchard receiver (`d[11] || pk_d[32]`)
static mut IVK_BUF: [u8; 64] = [0u8; 64];
static mut DIV_BUF: [u8; 11] = [0u8; 11];
static mut OUT_BUF: [u8; 43] = [0u8; 43];

#[no_mangle]
pub extern "C" fn ivk_ptr() -> *mut u8 {
    unsafe { core::ptr::addr_of_mut!(IVK_BUF) as *mut u8 }
}

#[no_mangle]
pub extern "C" fn div_ptr() -> *mut u8 {
    unsafe { core::ptr::addr_of_mut!(DIV_BUF) as *mut u8 }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    unsafe { core::ptr::addr_of!(OUT_BUF) as *const u8 }
}

/// Derives the canonical 43-byte Orchard raw receiver (`d || pk_d`) on the Pallas curve
/// from the 64-byte Orchard IVK in `IVK_BUF` and 11-byte diversifier in `DIV_BUF`.
///
/// Returns `1` on success (result written to `OUT_BUF`), or `0` if `IVK_BUF` is not a valid
/// canonical Orchard incoming viewing key.
#[no_mangle]
pub extern "C" fn derive_orchard_receiver43() -> i32 {
    let ivk_bytes: [u8; 64] = unsafe { IVK_BUF };
    let div_bytes: [u8; 11] = unsafe { DIV_BUF };

    let maybe_ivk: Option<IncomingViewingKey> = IncomingViewingKey::from_bytes(&ivk_bytes).into();
    let Some(ivk) = maybe_ivk else {
        return 0;
    };

    let d = Diversifier::from_bytes(div_bytes);
    let addr = ivk.address(d);
    let raw = addr.to_raw_address_bytes();
    unsafe {
        OUT_BUF = raw;
    }
    1
}
