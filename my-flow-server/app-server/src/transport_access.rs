use std::net::IpAddr;
use std::net::SocketAddr;

use axum::extract::ConnectInfo;
use axum::extract::Request;
use axum::http::header::HOST;
use axum::http::header::ORIGIN;
use axum::http::uri::Authority;

use crate::request_processors::ApiError;

pub(crate) fn local_host(host: &str) -> bool {
    host.eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.to_canonical().is_loopback())
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Access {
    LocalBrowser,
    LocalBridge,
    Authenticated,
}

pub(crate) fn validate(request: &Request, access: Access) -> Result<(), ApiError> {
    let deny = || ApiError::forbidden("Yêu cầu không đúng nguồn hoặc địa chỉ được phép.");
    let headers = request.headers();
    let peer = request.extensions().get::<ConnectInfo<SocketAddr>>();
    let host = headers
        .get(HOST)
        .map(|v| {
            v.to_str()
                .ok()
                .and_then(|s| s.parse::<Authority>().ok())
                .ok_or_else(deny)
        })
        .transpose()?;
    let authority = request.uri().authority().or(host.as_ref());
    if let (Some(host), Some(authority)) = (&host, authority)
        && !host.as_str().eq_ignore_ascii_case(authority.as_str())
    {
        return Err(deny());
    }
    if access != Access::Authenticated {
        if peer.is_some_and(|ConnectInfo(addr)| !addr.ip().to_canonical().is_loopback())
            || (access == Access::LocalBrowser && peer.is_none())
        {
            return Err(deny());
        }
        // Direct in-process requests can have neither transport metadata nor a Host.
        if authority.is_none() && peer.is_some()
            || authority.is_some_and(|v| v.as_str().contains('@') || !local_host(v.host()))
        {
            return Err(deny());
        }
        // The local Astro proxy appends its client's address.
        for forwarded in headers.get_all("x-forwarded-for") {
            let local = forwarded
                .to_str()
                .ok()
                .and_then(|v| v.rsplit(',').next())
                .and_then(|v| v.trim().parse::<IpAddr>().ok())
                .is_some_and(|ip| ip.to_canonical().is_loopback());
            if !local {
                return Err(deny());
            }
        }
    }
    // Browser requests, including WebSocket upgrades, must use this authority.
    // CLI and MCP clients do not normally send Origin.
    for origin in headers.get_all(ORIGIN) {
        let origin = origin.to_str().map_err(|_| deny())?;
        let matches = origin
            .strip_prefix("http://")
            .or_else(|| origin.strip_prefix("https://"))
            .zip(authority)
            .is_some_and(|(from, to)| from.eq_ignore_ascii_case(to.as_str()));
        if !matches {
            return Err(deny());
        }
    }
    Ok(())
}
