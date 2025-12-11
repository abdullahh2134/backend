import { clearTokenCache } from "./zohoService.js";

export class ZohoAPIError extends Error {
  constructor(message, statusCode, zohoCode, isRetryable = false) {
    super(message);
    this.name = 'ZohoAPIError';
    this.statusCode = statusCode;
    this.zohoCode = zohoCode;
    this.isRetryable = isRetryable;
  }
}

function isTokenError(error) {
  return (
    error.response?.status === 401 ||
    error.response?.data?.code === 1003 ||
    error.message?.toLowerCase().includes('token') ||
    error.message?.toLowerCase().includes('unauthorized')
  );
}

export async function safeZohoCall(apiCall, options = {}) {
  const {
    operation = "Zoho API Call",
    retryOnTokenError = true,
    throwOnError = false
  } = options;

  try {
    return await apiCall();

  } catch (error) {
    const isToken = isTokenError(error);
    const statusCode = error.response?.status || 500;
    const zohoCode = error.response?.data?.code;
    const errorMessage = error.response?.data?.message || error.message;

    if (process.env.NODE_ENV === 'development') {
      console.error(`❌ ${operation} failed:`, {
        status: statusCode,
        message: errorMessage,
        zohoCode,
        isTokenError: isToken
      });
    }

    if (isToken && retryOnTokenError) {
      console.log(`🔄 Token invalid for ${operation}, clearing cache and retrying...`);
      clearTokenCache();
      
      try {
        return await apiCall();
      } catch (retryError) {
        const retryMessage = retryError.response?.data?.message || retryError.message;
        
        if (process.env.NODE_ENV === 'development') {
          console.error(`❌ ${operation} retry failed:`, retryMessage);
        }

        if (throwOnError) {
          throw new ZohoAPIError(
            `Failed after retry: ${retryMessage}`,
            retryError.response?.status || 500,
            retryError.response?.data?.code,
            false
          );
        }
        return null;
      }
    }

    if (throwOnError) {
      throw new ZohoAPIError(
        errorMessage,
        statusCode,
        zohoCode,
        isToken
      );
    }

    return null;
  }
}

export async function safeZohoCallWithResponse(apiCall, options = {}) {
  try {
    const data = await safeZohoCall(apiCall, { ...options, throwOnError: true });
    return { success: true, data };
  } catch (error) {
    const isZohoError = error instanceof ZohoAPIError;
    
    return {
      success: false,
      error: isZohoError ? error.message : 'Zoho API request failed',
      statusCode: isZohoError ? error.statusCode : 500,
      retryable: isZohoError ? error.isRetryable : false
    };
  }
}

export function extractZohoData(response, dataPath = "data", defaultValue = []) {
  try {
    if (!response) return defaultValue;
    
    const parts = dataPath.split('.');
    let value = response;
    
    for (const part of parts) {
      value = value?.[part];
      if (value === undefined) return defaultValue;
    }
    
    return value ?? defaultValue;
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.error('❌ Error extracting Zoho data:', error.message);
    }
    return defaultValue;
  }
}

export function handleZohoError(error, operationName = "Zoho Operation", defaultValue = null) {
  if (process.env.NODE_ENV === 'development') {
    console.error(`⚠️ ${operationName}:`, {
      message: error.message,
      status: error.response?.status,
      code: error.response?.data?.code
    });
  }
  return defaultValue;
}